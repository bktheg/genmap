export const PUBLISH_VARIABLES:{ name:string, purpose:string }[] = [
    { name: 'AWS_ACCESS_KEY_ID', purpose: 'Zugangsschlüssel' },
    { name: 'AWS_SECRET_ACCESS_KEY', purpose: 'geheimes Passwort zum Zugangsschlüssel' },
    { name: 'AWS_REGION', purpose: 'Standort des Speichers' },
    { name: 'AWS_PUBLIC_BUCKET', purpose: 'Name des öffentlichen Speichers' },
    { name: 'AWS_CLOUDFRONT_DISTRIBUTION_ID', purpose: 'Kennung der Auslieferung (CloudFront)' },
    { name: 'SERVER_URL', purpose: 'Internetadresse der veröffentlichten Karte' }
]

export interface PublishConfig {
    accessKeyId:string
    secretAccessKey:string
    region:string
    publicBucket:string
    distributionId:string
    serverUrl:string
    // optional S3-compatible test endpoint (S3_ENDPOINT), null for the real AWS store
    s3Endpoint:string|null
}

type Environment = { [key:string]:string|undefined }

export function missingVariables(env:Environment):string[] {
    return PUBLISH_VARIABLES
        .map(v => v.name)
        .filter(name => {
            const value = env[name]
            return value === undefined || value === null || value.trim() === ''
        })
}

export function readPublishConfig(env:Environment):PublishConfig {
    const missing = missingVariables(env)
    if( missing.length > 0 ) {
        throw new Error('Für das Veröffentlichen fehlen Einträge in der .env-Datei: ' + missing.join(', '))
    }

    const serverUrl = env.SERVER_URL.trim().replace(/\/+$/, '')
    if( !/^https?:\/\/[^\/\s]+/.test(serverUrl) ) {
        throw new Error('SERVER_URL in der .env-Datei muss mit http:// oder https:// beginnen und eine Adresse enthalten')
    }
    const region = env.AWS_REGION.trim()
    if( !/^[a-z0-9-]+$/.test(region) ) {
        throw new Error('AWS_REGION in der .env-Datei ist ungültig (erwartet z. B. eu-west-1, nur Kleinbuchstaben, Ziffern und "-")')
    }
    const bucket = env.AWS_PUBLIC_BUCKET.trim()
    if( /[\/:\s]/.test(bucket) ) {
        throw new Error('AWS_PUBLIC_BUCKET in der .env-Datei darf nur den Namen des Speichers enthalten, ohne "s3://" und ohne "/"')
    }

    return {
        accessKeyId: env.AWS_ACCESS_KEY_ID.trim(),
        secretAccessKey: env.AWS_SECRET_ACCESS_KEY.trim(),
        region,
        publicBucket: bucket,
        distributionId: env.AWS_CLOUDFRONT_DISTRIBUTION_ID.trim(),
        serverUrl,
        s3Endpoint: readS3Endpoint(env)
    }
}

// Optional test setting, not part of PUBLISH_VARIABLES. Never named AWS_ENDPOINT_URL*: the SDK would pick that up by itself.
export function readS3Endpoint(env:Environment):string|null {
    const value = env.S3_ENDPOINT
    if( value === undefined || value === null || value.trim() === '' ) {
        return null
    }
    const text = value.trim().replace(/\/$/, '')
    let url:URL|null = null
    try {
        url = new URL(text)
    }
    catch( e ) {
        url = null
    }
    if( !/^https?:\/\/[^\/\s?#@]+$/.test(text) || url === null || url.hostname === '' ) {
        throw new Error('S3_ENDPOINT in der .env-Datei muss aus http:// oder https:// und einer Adresse (mit Port) ohne Pfad bestehen, z. B. http://localhost:9000, gefunden: "' + value.trim() + '"')
    }
    if( isAwsHost(url.hostname) ) {
        throw new Error('S3_ENDPOINT darf nicht auf AWS zeigen (' + url.hostname + '): die Einstellung ist nur für einen Test-Speicher gedacht, für den echten Speicher leer lassen.')
    }
    return text
}

// Hosts of AWS S3 and CloudFront (also with a trailing dot and in the China regions).
export function isAwsHost(hostname:string):boolean {
    const host = hostname.toLowerCase().replace(/\.$/, '')
    return /(^|\.)(amazonaws\.com|amazonaws\.com\.cn|cloudfront\.net|on\.aws)$/.test(host)
}

// The endpoint part of the S3 client options: without S3_ENDPOINT exactly the AWS endpoint of the region (no path style).
export function s3EndpointOptions(config:PublishConfig):{ endpoint:string, forcePathStyle?:boolean } {
    if( config.s3Endpoint ) {
        return { endpoint: config.s3Endpoint, forcePathStyle: true }
    }
    return { endpoint: 'https://s3.' + config.region + '.amazonaws.com' }
}

export const DEFAULT_TILE_CACHE_SECONDS = 3600

const MAX_TILE_CACHE_SECONDS = 31536000

// Optional setting, not part of PUBLISH_VARIABLES (which are all mandatory).
export function readTileCacheSeconds(env:Environment):number {
    const value = env.TILE_CACHE_SECONDS
    if( value === undefined || value === null || value.trim() === '' ) {
        return DEFAULT_TILE_CACHE_SECONDS
    }
    const text = value.trim()
    if( !/^\d+$/.test(text) || !Number.isSafeInteger(Number(text)) ) {
        throw new Error('TILE_CACHE_SECONDS in der .env-Datei muss eine ganze Zahl von 0 oder größer sein (Sekunden), gefunden: "' + text + '"')
    }
    if( Number(text) > MAX_TILE_CACHE_SECONDS ) {
        throw new Error('TILE_CACHE_SECONDS in der .env-Datei darf höchstens ' + MAX_TILE_CACHE_SECONDS + ' (ein Jahr) betragen, gefunden: "' + text + '"')
    }
    return Number(text)
}

export function maskKeyId(id:string):string {
    if( id.length < 12 ) {
        return '…' + id.slice(-4)
    }
    return id.slice(0, 4) + '…' + id.slice(-4)
}

export function overriddenVariables(fileValues:Environment, env:Environment):string[] {
    return PUBLISH_VARIABLES
        .map(v => v.name)
        .filter(name => {
            const fromFile = fileValues[name]
            return fromFile !== undefined && fromFile.trim() !== '' && env[name] !== undefined && env[name].trim() !== fromFile.trim()
        })
}

export function validateKreisIds(value:string | string[]):string[] {
    const text = Array.isArray(value) ? value.join(',') : value
    const ids = text.split(',').map(id => id.trim())
    ids.forEach(id => {
        if( !/^[a-z0-9_-]+$/.test(id) ) {
            throw new Error('Ungültige Kreis-Id "' + id + '": erlaubt sind nur Kleinbuchstaben, Ziffern, "-" und "_" (kommagetrennt, ohne leere Einträge)')
        }
    })
    return ids.filter((id, index) => ids.indexOf(id) === index)
}


export interface OwnedKreise {
    kreise:string[]
    configured:boolean
}

// Optional setting OWNED_KREISE=dortmund,koeln. Not part of PUBLISH_VARIABLES (those are mandatory).
// An invalid entry is a hard error, never silently ignored.
export function parseOwnedKreise(env:Environment):OwnedKreise {
    const value = env.OWNED_KREISE
    if( value === undefined || value === null || value.trim() === '' ) {
        return { kreise: [], configured: false }
    }
    try {
        return { kreise: validateKreisIds(value), configured: true }
    }
    catch( e ) {
        throw new Error('OWNED_KREISE in der .env-Datei ist ungültig: ' + e.message)
    }
}

export function notOwned(requested:string[], owned:string[]):string[] {
    return requested.filter(kreis => owned.indexOf(kreis) < 0)
}

// Lines of the German warning; empty if nothing needs to be asked.
export function ownershipLines(requested:string[], owned:OwnedKreise):string[] {
    if( requested.length === 0 ) {
        return []
    }
    if( !owned.configured ) {
        return [
            'Die Eigentümerschaft wurde nicht geprüft: OWNED_KREISE ist in der .env-Datei nicht gesetzt (Kreise: ' + requested.join(', ') + ').',
            'Tragen Sie Ihre eigenen Kreise ein, z. B. OWNED_KREISE=dortmund,bochum, dann fragt genmap nur bei fremden Kreisen nach.'
        ]
    }
    const foreign = notOwned(requested, owned.kreise)
    if( foreign.length === 0 ) {
        return []
    }
    return [
        'Nicht Ihr eigener Kreis: ' + foreign.join(', ') + '. Ihre eigenen Kreise (OWNED_KREISE): ' + owned.kreise.join(', ') + '.'
    ]
}
