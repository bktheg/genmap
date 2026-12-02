import { consola, LogLevels } from "consola";

// Imported first by cli.ts: modules print info lines while they load, but the output of
// publish-policy must contain only the JSON because it is redirected into a file.
if( process.argv.slice(2).find(arg => !arg.startsWith('-')) === 'publish-policy' ) {
    consola.level = LogLevels.warn
}
