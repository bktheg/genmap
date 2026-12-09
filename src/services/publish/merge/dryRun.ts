import * as path from 'path'
import * as localContribution from '#services/publish/merge/localContribution'
import * as manifestDiff from '#services/publish/merge/manifestDiff'
import * as manifestStore from '#services/publish/store/manifestStore'
import { CONTRIBUTION_FOLDER, MANIFEST_FILE, sha256Hex } from '#services/publish/contribution/contributionManifest'
import type { ContributionManifest } from '#services/publish/contribution/contributionManifest'
import type { Store } from '#services/publish/store/s3Client'

export interface KreisDiff {
    kreis:string
    local:ContributionManifest
    remote:ContributionManifest|null
    diff:manifestDiff.ManifestDiff
}

const TOOLS:localContribution.LocalTools = { sha256Hex, parseManifest: manifestDiff.parseManifest, manifestFile: MANIFEST_FILE }

export function defaultBaseDir():string {
    if( !process.env.KATASTER_PATH ) {
        throw new Error('KATASTER_PATH ist nicht gesetzt. Bitte den Eintrag in der .env-Datei ergänzen (siehe docs/publishing-access.md) oder den Betreuer fragen.')
    }
    return path.join(process.env.KATASTER_PATH, CONTRIBUTION_FOLDER)
}

// Reads all local contributions first (no network), then compares each with its published manifest.
// Only GetObject is ever sent.
export async function dryRun(store:Store, requested:string[], baseDir:string):Promise<KreisDiff[]> {
    const kreise = requested.filter((k, i) => requested.indexOf(k) === i)
    const locals:ContributionManifest[] = kreise.map(kreis => localContribution.readLocalContribution(baseDir, kreis, TOOLS))
    const result:KreisDiff[] = []
    for( let i = 0; i < kreise.length; i++ ) {
        const remote = await manifestStore.readRemoteManifest(store, kreise[i])
        result.push({ kreis: kreise[i], local: locals[i], remote, diff: manifestDiff.compareManifests(locals[i], remote) })
    }
    return result
}
