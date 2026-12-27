import type { Express } from 'express';
import type { Server } from 'http';
import { consola } from 'consola';

// Express 5 also calls the listen callback when listening fails and passes the error to it
export function listen(app:Express, port:number|string, report:(message:string) => void = message => consola.error(message)):Server {
    return app.listen(Number(port), (error?:NodeJS.ErrnoException) => {
        if( !error ) {
            consola.success(`Preview läuft auf Port ${port}`);
            return;
        }
        process.exitCode = 1;
        report(error.code === 'EADDRINUSE'
            ? `Die Preview wurde nicht gestartet: Port ${port} ist bereits belegt. Bitte das andere Programm beenden oder mit der Umgebungsvariable PREVIEW_PORT einen anderen Port wählen.`
            : `Die Preview wurde nicht gestartet (Port ${port}): ${error.message}`);
    });
}
