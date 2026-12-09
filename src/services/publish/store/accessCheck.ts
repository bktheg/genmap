export type AccessProblem = 'invalid-key' | 'wrong-secret' | 'denied' | 'no-bucket' | 'network' | 'clock' | 'region' | 'expired' | 'unknown'

const NETWORK_CODES = ['ENOTFOUND', 'ECONNREFUSED', 'ETIMEDOUT', 'EAI_AGAIN', 'ECONNRESET', 'EHOSTUNREACH', 'ENETUNREACH', 'ECONNABORTED', 'EPROTO', 'CERT_HAS_EXPIRED', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'DEPTH_ZERO_SELF_SIGNED_CERT', 'SELF_SIGNED_CERT_IN_CHAIN']
const NETWORK_NAMES = ['TimeoutError', 'RequestTimeout', 'RequestTimeoutException', 'NetworkingError']
const INVALID_KEY_NAMES = ['InvalidAccessKeyId', 'UnrecognizedClientException', 'InvalidClientTokenId']
const DENIED_NAMES = ['AccessDenied', 'AccessDeniedException']

function hasNetworkCode(error:any, depth:number):boolean {
    if( !error || depth > 3 ) {
        return false
    }
    if( NETWORK_CODES.indexOf(error.code) >= 0 ) {
        return true
    }
    if( hasNetworkCode(error.cause, depth + 1) ) {
        return true
    }
    return Array.isArray(error.errors) && error.errors.some(e => hasNetworkCode(e, depth + 1))
}

export function classifyAwsError(error:any):AccessProblem {
    if( !error ) {
        return 'unknown'
    }
    const names = [error.name, error.Code, error.code]
    const has = (candidates:string[]) => names.some(n => candidates.indexOf(n) >= 0)

    if( has(INVALID_KEY_NAMES) ) {
        return 'invalid-key'
    }
    if( has(['SignatureDoesNotMatch']) ) {
        return 'wrong-secret'
    }
    if( has(['RequestTimeTooSkewed']) ) {
        return 'clock'
    }
    if( has(['ExpiredToken', 'ExpiredTokenException', 'InvalidToken']) ) {
        return 'expired'
    }
    if( has(['PermanentRedirect', 'AuthorizationHeaderMalformed', 'IllegalLocationConstraintException']) || (error.$metadata && error.$metadata.httpStatusCode === 301) ) {
        return 'region'
    }
    if( has(['NoSuchBucket']) ) {
        return 'no-bucket'
    }
    if( has(DENIED_NAMES) || (error.$metadata && error.$metadata.httpStatusCode === 403) ) {
        return 'denied'
    }
    if( has(NETWORK_NAMES) || hasNetworkCode(error, 0) ) {
        return 'network'
    }
    return 'unknown'
}

export function isGlobalProblem(problem:AccessProblem):boolean {
    return problem === 'invalid-key' || problem === 'wrong-secret' || problem === 'network' || problem === 'clock' || problem === 'region' || problem === 'expired'
}

export function describeError(error:any):string {
    if( !error ) {
        return ''
    }
    const name = error.name || error.Code || error.code || ''
    const status = error.$metadata && error.$metadata.httpStatusCode
    return [name, status ? 'HTTP ' + status : ''].filter(part => part).join(', ')
}

export function problemMessage(problem:AccessProblem, what:string, detail?:string):string {
    switch( problem ) {
        case 'invalid-key':
            return 'Der Zugangsschlüssel (AWS_ACCESS_KEY_ID) ist unbekannt oder wurde gelöscht.'
        case 'wrong-secret':
            return 'Das geheime Passwort (AWS_SECRET_ACCESS_KEY) passt nicht zum Zugangsschlüssel.'
        case 'denied':
            return 'Es fehlt die Berechtigung: ' + what + '.'
        case 'no-bucket':
            return 'Der öffentliche Speicher existiert nicht, bitte AWS_PUBLIC_BUCKET prüfen.'
        case 'network':
            return 'Keine Verbindung zu AWS. Bitte Internetverbindung und AWS_REGION prüfen.'
        case 'clock':
            return 'Die Uhrzeit dieses Computers weicht zu stark ab. Bitte Datum und Uhrzeit prüfen.'
        case 'region':
            return 'Der öffentliche Speicher liegt in einer anderen Region, bitte AWS_REGION prüfen.'
        case 'expired':
            return 'Der Zugang ist abgelaufen oder ungültig (AWS_SESSION_TOKEN oder ein alter Schlüssel im Computer?). Bitte die Zugangsdaten in der .env-Datei prüfen.'
        default:
            return 'Unerwarteter Fehler bei: ' + what + (detail ? ' (' + detail + ')' : '') + '.'
    }
}

// GetObject of a key that does not exist: 404 NoSuchKey (only when ListBucket is allowed, otherwise 403).
export function isNoSuchKey(error:any):boolean {
    if( !error ) {
        return false
    }
    const name = error.name || error.Code || error.code || ''
    return name === 'NoSuchKey' || (!!error.$metadata && error.$metadata.httpStatusCode === 404 && name !== 'NoSuchBucket')
}

// German message for a failed read of one object; always names the key.
export function describeReadFailure(key:string, error:any):string {
    const problem = classifyAwsError(error)
    const what = 'Lesen von ' + key
    switch( problem ) {
        case 'unknown':
            return 'Unerwarteter Fehler beim Lesen von ' + key + ' (' + describeError(error) + ').'
        case 'network':
            return problemMessage(problem, what) + ' (' + what + ')'
        default:
            return problemMessage(problem, what) + (problem === 'denied' ? '' : ' (' + what + ')')
    }
}

// A conditional write (IfMatch / IfNoneMatch) that did not match: 412, a concurrent conflicting request
// (409 ConditionalRequestConflict) or, for IfMatch on a deleted key, NoSuchKey. The caller re-reads and retries.
export function isConflict(error:any):boolean {
    if( !error ) {
        return false
    }
    const name = error.name || error.Code || error.code || ''
    const status = error.$metadata && error.$metadata.httpStatusCode
    return name === 'PreconditionFailed' || name === 'ConditionalRequestConflict' || name === 'NoSuchKey' || status === 412 || status === 409
}

// German message for a failed write or delete of one object; always names the key.
export function describeWriteFailure(key:string, error:any):string {
    const problem = classifyAwsError(error)
    const what = 'Schreiben von ' + key
    switch( problem ) {
        case 'unknown':
            return 'Unerwarteter Fehler beim Schreiben von ' + key + ' (' + describeError(error) + ').'
        case 'denied':
            return 'Es fehlt die Berechtigung zum Schreiben von ' + key + '.'
        default:
            return problemMessage(problem, what) + ' (' + what + ')'
    }
}

export function missingVersionMessage(what:string, key:string, action:'Schreiben'|'Löschen'):string {
    return 'Für ' + what + ' ' + key + ' liegt keine Versionskennung vor; das ' + action + ' wäre nicht sicher, deshalb wurde nichts geändert. Bitte den Betreuer informieren.'
}
