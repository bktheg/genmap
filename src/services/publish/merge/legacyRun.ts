import * as fs from 'fs'
import * as path from 'path'
import * as concurrency from '#utils/concurrency'
import * as metadataStore from '#services/publish/store/metadataStore'
import * as contributionManifest from '#services/publish/contribution/contributionManifest'
import * as legacyPlan from '#services/publish/merge/legacyPlan'
import * as publishRun from '#services/publish/merge/publishRun'
import type { Store } from '#services/publish/store/s3Client'

// Reading the files in the old format at the bucket root and saving them before they are overwritten.

export const BACKUP_FOLDER = 'out_backup_metadata'
const CONCURRENCY = 4

// Head of every listed name; names that are not listed do not exist. Never asks about a missing key.
export async function rootHeads(store:Store, names:string[]):Promise<{ [name:string]:metadataStore.RemoteMetadata }> {
    const prefixes:string[] = []
    for( const name of names ) {
        const prefix = legacyPlan.FAMILIES.filter(family => name.indexOf(family) === 0)[0] || name
        if( prefixes.indexOf(prefix) < 0 ) {
            prefixes.push(prefix)
        }
    }
    const listed = new Set<string>()
    for( const prefix of prefixes ) {
        (await metadataStore.listNames(store, prefix)).forEach(rest => listed.add(prefix + rest))
    }
    const heads:{ [name:string]:metadataStore.RemoteMetadata } = {}
    await concurrency.forEachLimit(names.filter(name => listed.has(name)), CONCURRENCY, async (name) => {
        const head = await metadataStore.headObject(store, name)
        if( head !== null ) {
            heads[name] = head
        }
    })
    return heads
}

// Compares the published admin.json with the one that is to be written. exists: whether it is listed.
export async function checkLive(store:Store, newAdminText:string, exists:boolean):Promise<legacyPlan.LiveCheck> {
    if( !exists ) {
        return { state: 'absent' }
    }
    const next = legacyPlan.parseAdmin(newAdminText)
    if( next === null ) {
        return { state: 'unreadable', reason: 'Die lokale admin.json ist fehlerhaft.' }
    }
    let bytes:Buffer|null
    try {
        bytes = await metadataStore.readObject(store, legacyPlan.ADMIN_FILE)
    }
    catch( e ) {
        return { state: 'unreadable', reason: e.message }
    }
    if( bytes === null ) {
        return { state: 'absent' }
    }
    const live = legacyPlan.parseAdmin(bytes.toString('utf8'))
    if( live === null ) {
        return { state: 'unreadable', reason: 'Die veröffentlichte admin.json ist fehlerhaft, bitte den Betreuer informieren.' }
    }
    const lost = legacyPlan.lostContent(live, next)
    return legacyPlan.lostItems(lost).length === 0 ? { state: 'ok' } : { state: 'lost', lost }
}

// The question whether content may disappear from the website. It knows nothing about --yes on purpose,
// and without a terminal the answer is no.
export function lossQuestion(interactive:() => boolean, ask:(question:string) => Promise<boolean>, warn:(line:string) => void):(lines:string[]) => Promise<boolean> {
    return async (lines) => {
        if( !interactive() ) {
            return false
        }
        lines.forEach(warn)
        return ask('Diese Inhalte wirklich von der Webseite entfernen? (j/N)')
    }
}

export interface RootBackup {
    // the run folder, null as long as nothing was saved
    dir:() => string|null
    // Saves the published bytes of a root file that is about to be overwritten. Throws if that is not possible.
    save:(store:Store, name:string) => Promise<void>
    // to be called after the file was overwritten
    written:(name:string, sha256:string) => void
}

export function defaultBackupRoot():string {
    if( !process.env.KATASTER_PATH ) {
        throw new Error('KATASTER_PATH ist nicht gesetzt')
    }
    return path.join(process.env.KATASTER_PATH, BACKUP_FOLDER)
}

export function createBackup(root:string, now?:Date):RootBackup {
    let dir:string|null = null
    const ownWrites = new Map<string, string>()
    const createDir = () => {
        if( dir !== null ) {
            return dir
        }
        fs.mkdirSync(root, { recursive: true })
        const name = publishRun.runName(now || new Date())
        for( let n = 1; ; n++ ) {
            const candidate = path.join(root, n === 1 ? name : name + '-' + n)
            try {
                fs.mkdirSync(candidate)
                dir = candidate
                return dir
            }
            catch( e ) {
                if( e.code !== 'EEXIST' ) {
                    throw e
                }
            }
        }
    }
    return {
        dir: () => dir,
        async save(store, name) {
            const bytes = await metadataStore.readObject(store, name)
            if( bytes === null ) {
                return
            }
            // our own earlier write of this run needs no backup, the original is saved already
            if( ownWrites.get(name) === contributionManifest.sha256Hex(bytes) ) {
                return
            }
            try {
                let file = path.join(createDir(), name)
                // never replace the saved original after we have overwritten the file once
                for( let n = 2; ownWrites.has(name) && fs.existsSync(file); n++ ) {
                    file = path.join(dir, name + '.' + n)
                }
                fs.writeFileSync(file, bytes)
            }
            catch( e ) {
                throw new Error('Die Datei ' + name + ' konnte nicht gesichert werden (' + (e.code || e.message) + ') und wurde deshalb nicht überschrieben.')
            }
        },
        written(name, sha256) {
            ownWrites.set(name, sha256)
        }
    }
}
