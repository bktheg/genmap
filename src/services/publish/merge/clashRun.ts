import { consola } from 'consola'
import * as clashPlan from '#services/publish/merge/clashPlan'
import * as manifestStore from '#services/publish/store/manifestStore'
import type { ContributionManifest } from '#services/publish/contribution/contributionManifest'
import type { Store } from '#services/publish/store/s3Client'

// Reads the published manifests of all other Kreise (read only) and aborts if one of the ids of the
// Kreise to publish is already used there. Must run before anything is written.
export async function checkClashes(store:Store, locals:ContributionManifest[]):Promise<void> {
    consola.start('Prüfe auf Id-Konflikte mit anderen Kreisen')
    const requested = locals.map(l => l.kreis)
    let published:manifestStore.RemoteManifest[]
    try {
        published = await manifestStore.listRemoteManifests(store)
    }
    catch( e ) {
        const message = (e as Error).message
        // Only a manifest that does not parse ("Die Datei ...") gets the publish-verify hint; read errors keep their own message.
        if( !message.startsWith('Die Datei ') ) {
            throw e
        }
        throw new Error(message + '\nOhne lesbare Manifeste aller Kreise lässt sich nicht ausschließen, dass Ids doppelt vergeben sind. Mit "genmap publish-verify" lässt sich der öffentliche Stand prüfen.')
    }
    const others = published.filter(p => requested.indexOf(p.kreis) < 0)
    const clashes = clashPlan.findClashes(locals, others)
    if( clashes.length > 0 ) {
        throw new Error(clashPlan.summaryError(clashes))
    }
    consola.success('Keine Id-Konflikte mit anderen Kreisen (' + others.length + ' andere(s) Manifest gelesen)')
}
