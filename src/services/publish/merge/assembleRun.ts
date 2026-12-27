import * as fs from 'fs'
import * as path from 'path'
import * as metadataFragments from '#kataster/metadataFragments'
import * as objectKeys from '#services/publish/store/objectKeys'
import * as metadataAssemble from '#services/publish/merge/metadataAssemble'
import * as fragmentSource from '#services/publish/merge/fragmentSource'

// genmap metadata-assemble: reads the fragments and writes the assembled global files into a local folder. Never writes to AWS.

export const ASSEMBLED_FOLDER = 'out_metadata_assembled'
const FOREIGN_OUTPUT_FOLDERS = ['out_metadata', metadataFragments.METADATA_FRAGMENT_FOLDER]

// File systems of Windows and macOS ignore the case of names
function normalized(p:string):string {
    return process.platform === 'win32' || process.platform === 'darwin' ? p.toLowerCase() : p
}

// The five bucket keys this command owns inside the target folder
export const OWNED_KEYS = [objectKeys.METADATA_INDEX_KEY].concat(metadataAssemble.LEGACY_GLOBAL_FILES.map(objectKeys.metadataKey))

export function resolveOutDir(out:string|undefined, katasterPath:string|undefined):string {
    if( !out && !katasterPath ) {
        throw new Error('Die Umgebungsvariable KATASTER_PATH ist nicht gesetzt. Bitte sie setzen oder mit --out einen Zielordner angeben.')
    }
    const dir = path.resolve(out ? out : path.join(katasterPath, ASSEMBLED_FOLDER))
    const refuse = () => new Error(`Der Zielordner ${dir} wird von einem anderen Befehl beschrieben. Bitte einen anderen Ordner wählen.`)
    // the folder or a subfolder of one of the other commands, whatever KATASTER_PATH says
    const foreign = FOREIGN_OUTPUT_FOLDERS.map(normalized)
    if( normalized(dir).split(path.sep).some(segment => foreign.indexOf(segment) >= 0) ) {
        throw refuse()
    }
    // KATASTER_PATH itself holds the output of all commands
    if( katasterPath && normalized(dir) === normalized(path.resolve(katasterPath)) ) {
        throw refuse()
    }
    return dir
}

export function localFragmentDir(katasterPath:string|undefined):string {
    if( !katasterPath ) {
        throw new Error('Die Umgebungsvariable KATASTER_PATH ist nicht gesetzt, der Ordner out_metadata_kreise kann nicht gefunden werden.')
    }
    return path.resolve(katasterPath, metadataFragments.METADATA_FRAGMENT_FOLDER)
}

export interface AssembleResult {
    kreise:string[]
    // Kreise that are not part of the result (no manifest, invalid folder name)
    skipped:string[]
    written:string[]
    removed:string[]
}

// Writes the files (bucket key = relative path). Files among the owned keys that this format does not produce are
// removed; nothing else in the folder is touched.
// All new files are written under temporary names first and only moved into place when every write succeeded, so a
// failing write leaves the old files as they were. Old files are removed last.
export function writeAssembled(outDir:string, files:Map<string, string>):{ written:string[], removed:string[] } {
    const written:string[] = []
    const removed:string[] = []
    const planned:{ key:string, file:string, temp:string }[] = []
    try {
        for( const key of OWNED_KEYS ) {
            if( !files.has(key) ) {
                continue
            }
            const file = path.join(outDir, ...key.split('/'))
            const temp = file + '.tmp'
            planned.push({ key, file, temp })
            fs.mkdirSync(path.dirname(file), { recursive: true })
            fs.writeFileSync(temp, Buffer.from(files.get(key), 'utf8'))
        }
    }
    catch( e ) {
        planned.forEach(p => fs.rmSync(p.temp, { force: true }))
        throw e
    }
    for( const p of planned ) {
        fs.renameSync(p.temp, p.file)
        written.push(p.key)
    }
    for( const key of OWNED_KEYS ) {
        const file = path.join(outDir, ...key.split('/'))
        if( !files.has(key) && fs.existsSync(file) && fs.statSync(file).isFile() ) {
            fs.rmSync(file)
            removed.push(key)
        }
    }
    return { written, removed }
}

// genmap metadata: index.json lies next to the Kreis folders, so that the folder has the layout of metadata/ in the bucket
const LOCAL_INDEX_FILE = 'index.json'

export function removeLocalIndex(katasterPath:string):void {
    fs.rmSync(path.join(localFragmentDir(katasterPath), LOCAL_INDEX_FILE), { force: true })
}

export async function writeLocalIndex(katasterPath:string):Promise<{ kreise:string[], skipped:string[] }> {
    const dir = localFragmentDir(katasterPath)
    const { fragments, skipped } = await fragmentSource.loadAllFragmentsReport(fragmentSource.localSource(dir), 'v2')
    const files = metadataAssemble.assemble(fragments, 'v2')
    fs.writeFileSync(path.join(dir, LOCAL_INDEX_FILE), files.get(objectKeys.METADATA_INDEX_KEY), 'utf8')
    return { kreise: fragments.map(f => f.kreis), skipped }
}

export async function assembleToFolder(source:fragmentSource.FragmentSource, format:metadataAssemble.AssembleFormat, outDir:string):Promise<AssembleResult> {
    const { fragments, skipped } = await fragmentSource.loadAllFragmentsReport(source, format)
    const files = metadataAssemble.assemble(fragments, format)
    const result = writeAssembled(outDir, files)
    return { kreise: fragments.map(f => f.kreis), skipped, ...result }
}
