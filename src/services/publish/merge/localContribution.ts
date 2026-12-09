import * as fs from 'fs'
import * as path from 'path'
import type { ContributionManifest } from '#services/publish/contribution/contributionManifest'

// Passed in by the caller so that this module has no project imports and can be loaded by the
// plain .cjs specs (only type imports, which are erased).
export interface LocalTools {
    sha256Hex:(bytes:Buffer) => string
    parseManifest:(text:string, source:string) => ContributionManifest
    manifestFile:string
}

const MAX_LISTED = 10

function listPbf(dir:string, prefix:string, found:string[], problems:string[]):void {
    let entries:fs.Dirent[]
    try {
        entries = fs.readdirSync(dir, { withFileTypes: true })
    }
    catch( e ) {
        problems.push(dir + ' nicht lesbar (' + (e.code || e.message) + ')')
        return
    }
    entries.forEach(entry => {
        if( entry.isDirectory() ) {
            listPbf(path.join(dir, entry.name), prefix + entry.name + '/', found, problems)
        }
        else if( entry.name.endsWith('.pbf') ) {
            found.push(prefix + entry.name.substring(0, entry.name.length - 4))
        }
    })
}

export function readLocalContribution(baseDir:string, kreis:string, tools:LocalTools):ContributionManifest {
    const base = path.resolve(baseDir)
    const folder = path.resolve(base, kreis)
    if( path.dirname(folder) !== base ) {
        throw new Error('Ungültiger Kreis "' + kreis + '".')
    }
    const manifestPath = path.join(folder, tools.manifestFile)
    if( !fs.existsSync(folder) || !fs.existsSync(manifestPath) ) {
        throw new Error('Für den Kreis "' + kreis + '" gibt es keinen Beitrag in ' + folder + '. Bitte zuerst "genmap publish-prepare ' + kreis + '" ausführen.')
    }
    let text:string
    try {
        text = fs.readFileSync(manifestPath, 'utf-8')
    }
    catch( e ) {
        throw new Error('Die Datei ' + manifestPath + ' kann nicht gelesen werden (' + (e.code || e.message) + '). Bitte prüfen, ob die Datei vorhanden ist, oder "genmap publish-prepare ' + kreis + '" erneut ausführen.')
    }
    let manifest:ContributionManifest
    try {
        manifest = tools.parseManifest(text, manifestPath)
    }
    catch( e ) {
        throw new Error(e.message + ' Bitte "genmap publish-prepare ' + kreis + '" erneut ausführen.')
    }
    if( manifest.kreis !== kreis ) {
        throw new Error('Die Datei ' + manifestPath + ' gehört zu Kreis "' + manifest.kreis + '", erwartet war "' + kreis + '". Bitte "genmap publish-prepare ' + kreis + '" erneut ausführen.')
    }

    const problems:string[] = []
    Object.keys(manifest.tiles).forEach(tile => {
        const file = path.join(folder, ...tile.split('/')) + '.pbf'
        try {
            if( !fs.existsSync(file) ) {
                problems.push(tile + ' fehlt')
            }
            else if( tools.sha256Hex(fs.readFileSync(file)) !== manifest.tiles[tile] ) {
                problems.push(tile + ' verändert')
            }
        }
        catch( e ) {
            problems.push(file + ' nicht lesbar (' + (e.code || e.message) + ')')
        }
    })
    const found:string[] = []
    listPbf(folder, '', found, problems)
    found.filter(tile => !Object.prototype.hasOwnProperty.call(manifest.tiles, tile)).forEach(tile => problems.push(tile + ' nicht im Manifest'))

    if( problems.length > 0 ) {
        const listed = problems.slice(0, MAX_LISTED).join(', ') + (problems.length > MAX_LISTED ? ' und ' + (problems.length - MAX_LISTED) + ' weitere' : '')
        throw new Error('Der Beitrag von Kreis "' + kreis + '" stimmt nicht mehr mit seiner manifest.json überein (' + problems.length + ' Abweichungen: ' + listed + '). Bitte "genmap publish-prepare ' + kreis + '" erneut ausführen.')
    }
    return manifest
}
