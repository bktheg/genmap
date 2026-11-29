// Runs fn for every item with at most limit calls in parallel. After the first failure no new item is
// started; the first error is thrown once the running calls have finished.
export async function forEachLimit<T>(items:T[], limit:number, fn:(item:T, index:number) => Promise<void>):Promise<void> {
    let next = 0
    let failed = false
    let failure:any = null
    const worker = async () => {
        while( !failed ) {
            const index = next++
            if( index >= items.length ) {
                return
            }
            try {
                await fn(items[index], index)
            }
            catch( e ) {
                if( !failed ) {
                    failed = true
                    failure = e
                }
                return
            }
        }
    }
    const workers:Promise<void>[] = []
    for( let i = 0; i < Math.min(Math.max(limit, 1), items.length); i++ ) {
        workers.push(worker())
    }
    await Promise.all(workers)
    if( failed ) {
        throw failure
    }
}
