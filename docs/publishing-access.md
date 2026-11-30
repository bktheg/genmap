# Zugang zum Veröffentlichen der Karte

Dieses Dokument beschreibt, wie der Zugang zum Veröffentlichen der Karte eingerichtet wird. Es gibt nur eine einzige Stelle für alle Zugangsdaten: die Datei `.env`. Es werden **keine** zusätzlichen Programme, Profile oder Skripte gebraucht.

**Was genmap selbst prüft:** `npm run genmap -- publish-check` prüft, ob alle Einträge in `.env` vorhanden sind, ob der Zugang angenommen wird und ob die nötigen Berechtigungen vorhanden sind. Dabei soll nichts verändert werden (siehe Hinweis „Prüfung ohne Änderung“ für den Betreuer).

**Was von Hand gemacht wird (genmap macht das nicht):**

- Zugänge für Mitwirkende anlegen und die Berechtigungen zuweisen (Betreuer, siehe unten).
- Änderungen am öffentlichen Speicher und an der Auslieferung (CloudFront) in der AWS-Konsole.
- Die einmalige Erneuerung der alten Schlüssel und Passwörter (Abschnitt „Rotation").

Es gibt **einen** öffentlichen Speicher und sonst nichts: keinen zweiten Speicher und keine private Kopie. Die Kacheln im öffentlichen Speicher sind der einzige Bestand. Wurde etwas Falsches veröffentlicht, wird es repariert, indem jeder Eigentümer seinen Kreis erneut veröffentlicht.

---

## Für Mitwirkende

### Was Sie vom Betreuer bekommen

Sie bekommen sechs Werte. Sie sind nur für Sie bestimmt:

| Eintrag in `.env` | Was es ist |
| --- | --- |
| `AWS_ACCESS_KEY_ID` | Ihr Zugangsschlüssel („Access Key ID" in Mails und in der Amazon-Oberfläche) |
| `AWS_SECRET_ACCESS_KEY` | das geheime Passwort zu Ihrem Zugangsschlüssel („Secret Access Key") |
| `AWS_REGION` | der Standort des Speichers, z. B. `eu-central-1` |
| `AWS_PUBLIC_BUCKET` | der Name des öffentlichen Speichers („Bucket") |
| `AWS_CLOUDFRONT_DISTRIBUTION_ID` | die Kennung der Auslieferung („CloudFront Distribution ID"), über die die Karte ins Netz gelangt |
| `SERVER_URL` | die Internetadresse der veröffentlichten Karte, z. B. `https://karte.example.org` |

### Werte eintragen

1. Öffnen Sie die Datei `.env` im Ordner von genmap (dort, wo auch `package.json` liegt). Gibt es sie noch nicht, kopieren Sie `.env.example` und nennen die Kopie `.env`.
2. Tragen Sie die sechs Werte ein, **eine Zeile pro Wert**, in der Form `NAME=Wert`:

   ```
   AWS_ACCESS_KEY_ID=AKIA...
   AWS_SECRET_ACCESS_KEY=...
   AWS_REGION=eu-central-1
   AWS_PUBLIC_BUCKET=...
   AWS_CLOUDFRONT_DISTRIBUTION_ID=...
   SERVER_URL=https://...
   ```

3. Wichtig: **keine Anführungszeichen**, **keine Leerzeichen** vor oder nach dem `=` und keine Leerzeichen am Zeilenende.
4. Speichern.

### Prüfen, ob alles funktioniert

```
npm run genmap -- publish-check --kreis <deine-kreis-id>
```

Mehrere Kreise werden mit Komma getrennt (`--kreis kreis1,kreis2`). Erlaubt sind Kleinbuchstaben, Ziffern, `-` und `_`.

Bei vollständiger Einrichtung sieht die Ausgabe so aus:

```
Zugangsschlüssel: AKIA…ABCD
Region: eu-central-1
✔ Lesen im öffentlichen Kachelset
✔ Lesen von Dateien im öffentlichen Kachelset
✔ Schreiben im öffentlichen Kachelset
✔ Schreiben der Kreis-Übersicht <deine-kreis-id>
✔ Auffrischen der Auslieferung (CloudFront)
✔ Alles in Ordnung: Veröffentlichen ist möglich.
```

Der Zugangsschlüssel wird nur gekürzt angezeigt. Prüfen Sie, ob die letzten vier Zeichen zu Ihrem Schlüssel passen.

### Was die Meldungen bedeuten

| Meldung | Bedeutung und was zu tun ist |
| --- | --- |
| `Für das Veröffentlichen fehlen Einträge in der .env-Datei: …` | Die genannten Zeilen fehlen oder sind leer. Eintragen und erneut prüfen. |
| `SERVER_URL in der .env-Datei muss mit http:// oder https:// beginnen` | Die Adresse ist unvollständig. |
| `Der Zugangsschlüssel (AWS_ACCESS_KEY_ID) ist unbekannt oder wurde gelöscht.` | Der Schlüssel stimmt nicht. Tippfehler oder Leerzeichen prüfen, sonst beim Betreuer nachfragen. |
| `Das geheime Passwort (AWS_SECRET_ACCESS_KEY) passt nicht zum Zugangsschlüssel.` | Das Passwort stimmt nicht. Es muss genau so eingetragen sein, wie Sie es erhalten haben. |
| `Es fehlt die Berechtigung: …` | Ihr Zugang darf das Genannte nicht. Meldung an den Betreuer weitergeben. |
| `Der öffentliche Speicher existiert nicht, bitte AWS_PUBLIC_BUCKET prüfen.` | Der Name des Speichers ist falsch. |
| `Keine Verbindung zu AWS. Bitte Internetverbindung und AWS_REGION prüfen.` | Keine Internetverbindung, oder die Region ist falsch geschrieben. |
| `AWS_REGION in der .env-Datei ist ungültig …` | Die Region ist falsch geschrieben (z. B. `eu-west-1`, keine Leerzeichen). |
| `AWS_PUBLIC_BUCKET in der .env-Datei darf nur den Namen …` | Nur den Namen des Speichers eintragen, ohne `s3://` und ohne `/`. |
| `Der öffentliche Speicher liegt in einer anderen Region, bitte AWS_REGION prüfen.` | Die Region passt nicht zum Speicher. |
| `Der Zugang ist abgelaufen oder ungültig …` | Alte oder abgelaufene Zugangsdaten sind aktiv. Zugangsdaten in der `.env` und im Computer prüfen. |
| `Die Auslieferung existiert nicht, bitte AWS_CLOUDFRONT_DISTRIBUTION_ID prüfen.` | Die Kennung der Auslieferung ist falsch. |
| `Unerwartet wurde die Testdatei … geschrieben.` / `Unerwartet wurde eine Auffrischung ausgelöst.` | Die Prüfung hat doch etwas verändert. Sofort den Betreuer informieren. |
| `Unerwarteter Fehler bei: … (Fehlername, HTTP …)` | Unbekannter Fehler; Meldung samt Klammer an den Betreuer weitergeben. Mit `--verbose` gibt es mehr Details. |
| `Die Uhrzeit dieses Computers weicht zu stark ab.` | Datum und Uhrzeit des Computers korrigieren. |
| `AWS_ACCESS_KEY_ID ist auch im Computer gesetzt …` | Auf Ihrem Computer ist bereits ein anderer Schlüssel eingestellt und gewinnt gegen die `.env`. Die Warnung nennt beide Schlüssel gekürzt. Den Schlüssel in den Windows-Umgebungsvariablen entfernen oder den Betreuer fragen. |

Ohne `--kreis` erscheint zusätzlich `Schreiben der Kreis-Übersicht: nicht geprüft (kein Kreis angegeben)`. Ist eine Prüfung fehlgeschlagen, sieht das Ende so aus (Beispiel):

```
✖ Schreiben der Kreis-Übersicht <deine-kreis-id>: Es fehlt die Berechtigung: Schreiben unter manifests/<deine-kreis-id>/.
✖ 1 Prüfung ist fehlgeschlagen
```

### Was `publish` am Ende meldet

Nach dem Veröffentlichen der Kacheln schreibt `genmap publish <kreise>` die Datei `tilesets/kataster1826/tilejson.json`, frischt die geänderten Pfade in der Auslieferung auf (nie `/*`, die Kacheln werden nicht aufgefrischt) und prüft zum Schluss über `SERVER_URL`, ob die Webseite das Kachelset sieht:

| Meldung | Bedeutung und was zu tun ist |
| --- | --- |
| `Die Webseite sieht das Kachelset: tilejson und Kachel … sind über … erreichbar (gzip, Ebenen: …).` | Alles in Ordnung. |
| `Die tilejson-Datei ist erreichbar, zeigt aber noch den alten Inhalt. Die Auffrischung … läuft möglicherweise noch …` | Nur eine Warnung. Das Auffrischen dauert bis zu einigen Minuten, dann `genmap publish <kreise>` noch einmal ausführen (es wird nichts erneut geschrieben, nur geprüft). |
| `Die Webseite sieht das Kachelset möglicherweise nicht:` mit Zeilen zu Status, gzip oder Ebenen | Die Daten sind veröffentlicht, aber über `SERVER_URL` kommt etwas Falsches an (z. B. falsche Adresse, Kachel nicht erreichbar, keine gzip-Auslieferung). Zeilen an den Betreuer weitergeben. Der Befehl endet mit Fehlercode 1. |
| `Die Daten sind veröffentlicht, aber die Auffrischung der Auslieferung ist fehlgeschlagen: …` | Es wurde nichts zurückgenommen. Die Meldung nennt die Pfade, die noch aufgefrischt werden müssen, und die fehlende Berechtigung (`cloudfront:CreateInvalidation`). Betreuer informieren. |

Die Datei `tilejson.json` enthält die echte `SERVER_URL` (Mapbox GL ersetzt keinen Platzhalter); `export-tiles` behält dagegen `{{SERVER_URL}}` für den lokalen Gebrauch. Alle Mitwirkenden müssen dieselbe `SERVER_URL` eintragen (es ist die öffentliche Adresse), sonst überschreiben sie die Datei gegenseitig. Ihr Inhalt (`bounds`) ergibt sich allein aus den Kreis-Übersichten `manifests/*/manifest.json`, daher ist sie für alle gleich.

### Wichtig

Die Datei `.env` enthält Ihr geheimes Passwort. Sie darf **niemals** verschickt, in ein Projekt hochgeladen (commit) oder weitergegeben werden. Sie ist von Git ausgeschlossen; lassen Sie es dabei. Ist die Datei doch einmal in falsche Hände geraten, sofort den Betreuer informieren: Der Schlüssel wird dann gesperrt und ein neuer ausgestellt.

---

## Für den Betreuer

### Ein Zugang pro Person

Legen Sie in AWS (IAM) für **jede Person einen eigenen Benutzer** mit Zugangsschlüssel an. Keine geteilten Schlüssel. Hängen Sie diesem Benutzer die folgende Richtlinie an.

Platzhalter:

- `<PUBLIC_BUCKET>`: Name des öffentlichen Speichers (= `AWS_PUBLIC_BUCKET`)
- `<KREIS_ID>`: Kreis-Id in Kleinbuchstaben. Die beiden Einträge mit `manifests/<KREIS_ID>/` **für jeden Kreis der Person wiederholen**.
- `<ACCOUNT_ID>`: 12-stellige AWS-Konto-Nummer
- `<DISTRIBUTION_ID>`: Kennung der CloudFront-Auslieferung (= `AWS_CLOUDFRONT_DISTRIBUTION_ID`)

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "KachelsetLesenSchreibenLoeschen",
      "Effect": "Allow",
      "Action": ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"],
      "Resource": "arn:aws:s3:::<PUBLIC_BUCKET>/tilesets/kataster1826/*"
    },
    {
      "Sid": "EigeneKreisUebersicht",
      "Effect": "Allow",
      "Action": ["s3:GetObject", "s3:PutObject"],
      "Resource": "arn:aws:s3:::<PUBLIC_BUCKET>/manifests/<KREIS_ID>/*"
    },
    {
      "Sid": "UebersichtenAllerKreiseLesen",
      "Effect": "Allow",
      "Action": "s3:GetObject",
      "Resource": "arn:aws:s3:::<PUBLIC_BUCKET>/manifests/*"
    },
    {
      "Sid": "MetadatenSchreiben",
      "Effect": "Allow",
      "Action": ["s3:GetObject", "s3:PutObject"],
      "Resource": [
        "arn:aws:s3:::<PUBLIC_BUCKET>/admin.json",
        "arn:aws:s3:::<PUBLIC_BUCKET>/allparzellen.json",
        "arn:aws:s3:::<PUBLIC_BUCKET>/eigentuemer.json",
        "arn:aws:s3:::<PUBLIC_BUCKET>/bezeichnungen.json",
        "arn:aws:s3:::<PUBLIC_BUCKET>/parzellen_*",
        "arn:aws:s3:::<PUBLIC_BUCKET>/mutterrollen_*",
        "arn:aws:s3:::<PUBLIC_BUCKET>/haeuserbuch_*"
      ]
    },
    {
      "Sid": "AuflistenNurInDenBenutztenOrdnern",
      "Effect": "Allow",
      "Action": "s3:ListBucket",
      "Resource": "arn:aws:s3:::<PUBLIC_BUCKET>",
      "Condition": {
        "StringLike": {
          "s3:prefix": ["tilesets/kataster1826/*", "manifests/*"]
        }
      }
    },
    {
      "Sid": "AuslieferungAuffrischen",
      "Effect": "Allow",
      "Action": "cloudfront:CreateInvalidation",
      "Resource": "arn:aws:cloudfront::<ACCOUNT_ID>:distribution/<DISTRIBUTION_ID>"
    }
  ]
}
```

Hinweise:

- **Gemeinsame Kacheln:** Veröffentlichen liest, überschreibt und löscht Kacheln, die mehrere Kreise gemeinsam haben. Die Richtlinie kann das nicht auf die eigenen Objekte einschränken. genmap sorgt selbst dafür, dass nur die Objekte des eigenen Kreises verändert werden.
- **Metadaten-Dateien:** `genmap publish --metadata` lädt nur Dateien hoch, die sich geändert haben. Dafür vergleicht es vorher die Prüfsumme der lokalen Datei mit der der veröffentlichten (`HeadObject`, gehört zu `s3:GetObject`), deshalb braucht die Richtlinie neben dem Schreiben auch das Lesen dieser Dateien. Die Dateien liegen im Wurzelverzeichnis des Speichers und heißen wie in `out_metadata` (`admin.json`, `allparzellen.json`, `eigentuemer.json`, `bezeichnungen.json`, `parzellen_<gemeinde>_<flur>.json`, `mutterrollen_<gemeinde>.json`, `haeuserbuch_<gemeinde>.json`); die Muster mit `*` ersetzen rund 270 Einzeleinträge. Die globalen Dateien soll bis zu Epic 4 (Fragmente) nur eine Person veröffentlichen.
- **`tilejson.json` und das Auflisten von `manifests/`:** Die tilejson-Datei liegt unter `tilesets/kataster1826/*` und braucht keine neue Berechtigung. `publish` listet aber `manifests/` (`s3:ListBucket` mit Präfix `manifests/`, durch die Bedingung `manifests/*` bereits erlaubt), um alle Kreis-Übersichten zu lesen und daraus die `bounds` zu berechnen. Das Auffrischen der Auslieferung braucht `cloudfront:CreateInvalidation`, das `publish-check` bereits prüft.
- **Fehlende Metadaten-Datei und `ListBucket`:** Ohne `s3:ListBucket` antwortet der Speicher auf eine Anfrage nach einer noch nicht vorhandenen Datei mit „kein Zugriff“ (403) statt „nicht vorhanden“ (404). `publish --metadata` bricht dann ab, statt die Datei für neu zu halten. Die Bedingung der Richtlinie oben erlaubt das Auflisten nur für `tilesets/kataster1826/*` und `manifests/*`; für ein Erstveröffentlichen von Metadaten mit einem eingeschränkten Zugang ist eine weitere Berechtigung `s3:ListBucket` ohne diese Bedingung nötig. Mit dem Zugang des Betreuers ist das nicht aufgefallen; mit einem eingeschränkten Zugang wird es erst in Story 3.4 geprüft.
- **Metadaten veröffentlichen:** `genmap publish --metadata [--dry-run] [--yes]` (auch zusammen mit Kreisen: `genmap publish dortmund --metadata`, dann zuerst die Kacheln). `--dry-run` zeigt nur neu/geändert/unverändert und schreibt nichts. Nach dem Schreiben wird jede Datei noch einmal geprüft.
- **Prüfung ohne Änderung:** `publish-check` schreibt bewusst nichts. Die Schreibrechte werden mit einer Schreibanfrage geprüft, die an einer Bedingung scheitern muss (`.publish-check` in den eigenen Ordnern), und die Berechtigung für die Auffrischung mit einer absichtlich ungültigen Anfrage.
- **Nur teilweise verifiziert:** Gegen das echte AWS wurde bisher nur der Fall „alle Berechtigungen vorhanden“ geprüft. Dass der Speicher die Bedingung der Schreibprüfung beachtet (sonst entsteht eine leere Datei `.publish-check`), dass CloudFront erst die Berechtigung und dann den Pfad prüft, und die Meldungen bei fehlenden Berechtigungen müssen mit dem ersten eingeschränkten Zugang (Epic 3) bestätigt werden. Die Berechtigung zum Löschen (`s3:DeleteObject`) wird nicht geprüft, weil das nicht ohne Änderung geht.
- **Kein zweiter Speicher:** Es ist nichts weiter in AWS anzulegen.

### Rotation (einmalig, manuell)

Die alten Skripte auf dem Server (VPS) enthalten Schlüssel und Passwörter im Klartext. Solange diese nicht erneuert sind, gelten sie als kompromittiert. Bitte abhaken und das Datum eintragen:

- [ ] AWS-Zugangsschlüssel aus den alten Upload-Skripten erneuert: neuen Schlüssel anlegen, in den Skripten auf dem VPS ersetzen, alten Schlüssel deaktivieren und löschen. Datum: ________
- [ ] Mapbox-Tokens erneuert (geheime und öffentliche, die die alten Skripte verwenden). Datum: ________
- [ ] Passwort der PostGIS-Datenbank geändert (kommt in den alten Skripten vor), auch in der `.env` aller Beteiligten. Datum: ________
- [ ] Alte Schlüssel im Verlauf der VPS-Skripte entfernt. Datum: ________
