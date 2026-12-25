import * as fs from 'fs'
import * as path from 'path'
import * as metadataFragments from '#kataster/metadataFragments'
import { consola } from 'consola'

// File system part of the per-Kreis fragments. Everything happens inside <katasterPath>/out_metadata_kreise/<kreis>.

function kreisFragmentDir(katasterPath:string, kreis:string):string {
    if( !katasterPath ) {
        throw new Error("KATASTER_PATH ist nicht gesetzt");
    }
    const base = path.resolve(katasterPath, metadataFragments.METADATA_FRAGMENT_FOLDER);
    const dir = path.resolve(base, kreis);
    if( path.dirname(dir) !== base ) {
        throw new Error(`Der Ordner für den Kreis "${kreis}" liegt nicht in ${base}`);
    }
    return dir;
}

// Removes the files of the known families (regular files only) that are not in keep
function removeOwnedFiles(dir:string, keep:Set<string>):void {
    for( const entry of fs.readdirSync(dir, { withFileTypes: true }) ) {
        if( entry.isFile() && !keep.has(entry.name) && metadataFragments.isOwnedFragmentFile(entry.name) ) {
            fs.rmSync(path.join(dir, entry.name));
        }
    }
}

// Writes the fragment files of one Kreis and the manifest. Files of the known families that are no longer
// produced are removed; nothing outside out_metadata_kreise/<kreis> is touched.
export function writeKreisFragments(katasterPath:string, kreis:string, admin:metadataFragments.LegacyExports['admin'], files:Map<string,string>):{ files:number } {
    const dir = kreisFragmentDir(katasterPath, kreis);
    fs.mkdirSync(dir, { recursive: true });

    const bytes = new Map<string,Buffer>();
    files.forEach((content, name) => bytes.set(name, Buffer.from(content, 'utf8')));
    const manifest = Buffer.from(metadataFragments.serializeMetadata(metadataFragments.buildFragmentManifest(kreis, admin, bytes)), 'utf8');

    // The old manifest goes first and the new one is written last: an interrupted run leaves no manifest
    // that claims files that do not match
    fs.rmSync(path.join(dir, metadataFragments.FRAGMENT_MANIFEST_FILE), { force: true });
    removeOwnedFiles(dir, new Set(bytes.keys()));
    bytes.forEach((content, name) => fs.writeFileSync(path.join(dir, name), content));
    fs.writeFileSync(path.join(dir, metadataFragments.FRAGMENT_MANIFEST_FILE), manifest);
    return { files: bytes.size + 1 };
}

// A Kreis without fragments: removes its files and manifest, and the directory if nothing foreign is left in it
export function removeKreisFragments(katasterPath:string, kreis:string):boolean {
    const dir = kreisFragmentDir(katasterPath, kreis);
    if( !fs.existsSync(dir) ) {
        return false;
    }
    removeOwnedFiles(dir, new Set());
    if( fs.readdirSync(dir).length == 0 ) {
        fs.rmdirSync(dir);
    }
    consola.info(`Kreis ${kreis}: alte Fragmente entfernt.`);
    return true;
}
