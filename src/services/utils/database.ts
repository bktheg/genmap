import pg from 'pg'
import * as dotenv from 'dotenv'
import { consola } from 'consola'

dotenv.config()

let client = null
let workerClients:pg.Client[] = []

export function getClient():pg.Client {
    if( !client ) {
        client = new pg.Client()

        client.connect().then(() => {
            consola.debug(`Verbunden mit PostGIS ${client.database} auf ${client.host}:${client.port}`)
        }).catch(console.error)
    }
    return client;
}

export async function getWorkerClients(count:number):Promise<pg.Client[]> {
    while( workerClients.length < count ) {
        const worker = new pg.Client()
        try {
            await worker.connect()
        }
        catch( e ) {
            await closeWorkerClients()
            throw e
        }
        workerClients.push(worker)
    }
    return workerClients.slice(0, count)
}

export async function closeWorkerClients():Promise<void> {
    const clients = workerClients
    workerClients = []
    const results = await Promise.allSettled(clients.map(c => c.end()))
    results.forEach(r => {
        if( r.status == 'rejected' ) {
            consola.error('Worker-Verbindung konnte nicht sauber geschlossen werden', r.reason)
        }
    })
}

export function close() {
    closeWorkerClients()
    if( client ) {
        client.end()
        client = null
    }
}
