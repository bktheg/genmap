export interface BoundsProviderOptions {
    // The bounds if the database never answered and nothing was loaded before.
    fallback:number[]
    // Longest wait for the database per request.
    timeoutMs:number
    // After a failure or timeout the database is not asked again for this long (the last good value or the fallback is served meanwhile).
    retryAfterMs:number
    now?:() => number
    onFailure?:(message:string) => void
}

// Serves the tilejson bounds without ever waiting longer than timeoutMs for the database:
// last successful value if there is one, otherwise the fallback (world extent).
export function createBoundsProvider(load:() => Promise<number[]>, options:BoundsProviderOptions):() => Promise<number[]> {
    const now = options.now || Date.now
    let last:number[]|null = null
    let retryNotBefore = 0
    let pending:Promise<number[]>|null = null
    return async () => {
        if( now() < retryNotBefore ) {
            return last || options.fallback
        }
        if( !pending ) {
            pending = new Promise<number[]>((resolve, reject) => {
                const timer = setTimeout(() => reject(new Error('Die Datenbank hat nicht innerhalb von ' + options.timeoutMs + ' ms geantwortet')), options.timeoutMs)
                load().then(
                    value => { clearTimeout(timer); resolve(value) },
                    error => { clearTimeout(timer); reject(error) }
                )
            })
            pending.then(() => { pending = null }, () => { pending = null })
        }
        try {
            last = await pending
            return last
        }
        catch( e ) {
            retryNotBefore = now() + options.retryAfterMs
            if( options.onFailure ) {
                options.onFailure(e && e.message ? e.message : String(e))
            }
            return last || options.fallback
        }
    }
}
