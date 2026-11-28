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
        await worker.connect()
        workerClients.push(worker)
    }
    return workerClients.slice(0, count)
}

export async function closeWorkerClients():Promise<void> {
    const clients = workerClients
    workerClients = []
    await Promise.all(clients.map(c => c.end()))
}

export function close() {
    closeWorkerClients().catch(console.error)
    if( client ) {
        client.end()
        client = null
    }
}
