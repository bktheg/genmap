# Zugang zum Veröffentlichen der Karte

Eine Schritt-für-Schritt-Anleitung für Mitwirkende finden Sie in [veroeffentlichen.md](veroeffentlichen.md).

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

### Eigene Kreise eintragen (empfohlen)

Tragen Sie in der `.env` die Kreise ein, für die Sie zuständig sind, kommagetrennt:

```
OWNED_KREISE=dortmund,koeln
```

Veröffentlichen Sie (`publish-prepare` oder `publish`) einen Kreis, der nicht in dieser Liste steht, zeigt genmap eine Warnung und fragt `Trotzdem fortfahren? (j/N)`; nur eine ausdrückliche Zustimmung setzt fort. Ist `OWNED_KREISE` nicht gesetzt, meldet `publish`, dass die Eigentümerschaft nicht geprüft wurde, und fragt genauso; `publish-prepare` (arbeitet nur lokal) sagt dann nichts und fragt nicht. Ohne Terminal (z. B. in einem Skript) bricht der Befehl ab, außer mit `--yes`. `publish --dry-run` warnt nur und fragt nicht, weil nichts geschrieben wird. `publish-check` zeigt die eingetragenen Kreise an.

Das ist ein Sicherheitsnetz gegen Versehen, **keine Sperre**: AWS kann nicht prüfen, wem ein Kreis gehört. Die Liste darf Kleinbuchstaben, Ziffern, `-` und `_` enthalten; ein ungültiger Eintrag ist ein Fehler.

### Id-Konflikte mit anderen Kreisen

Gemeinde-, Bürgermeisterei- und Kreis-Ids müssen über alle Kreise hinweg eindeutig sein. `publish` (auch mit `--dry-run`) liest deshalb vor dem Schreiben die veröffentlichten Manifeste der anderen Kreise und bricht mit „Id-Konflikt“ ab, wenn eine Id oder ein fid-Präfix dort schon steht; es wurde dann nichts veröffentlicht. Wurde eine Gemeinde von einem Kreis in einen anderen verschoben, muss zuerst der alte Kreis ohne sie veröffentlicht werden (`publish-prepare` und `publish` für den alten Kreis), danach der neue; oder beide Kreise in einem Aufruf (`publish alt neu`) veröffentlichen, das ist auch der Weg, wenn Gemeinden zwischen zwei Kreisen getauscht wurden. Sonst muss die Id in einem der beiden Kreise umbenannt werden.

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
✔ Schreiben der Metadaten-Fragmente <deine-kreis-id>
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

Danach lädt derselbe Befehl die **Metadaten-Fragmente** aus `KATASTER_PATH/out_metadata_kreise/<kreis>/` (erzeugt von `genmap metadata`) nach `metadata/<kreis>/` und erzeugt daraus, je nach `--metadata-format`, was davon abgeleitet ist: `v2` (**Standard**) nur den Index `metadata/index.json` (im Wurzelverzeichnis wird dann nichts geschrieben oder aufgefrischt); `legacy` nur die **Dateien im alten Format**, die die Webseite liest; `both` beides. Die alten Dateien werden also nur auf ausdrücklichen Wunsch angefasst. Es werden nur geänderte Dateien übertragen, in der Reihenfolge Fragmente, `parzellen_*`/`mutterrollen_*`/`haeuserbuch_*`, `allparzellen`, `eigentuemer`, `bezeichnungen`, `admin.json`, Index. Gelöscht wird nie etwas. Beschädigte eigene Fragmente oder Ids, die ein anderer Kreis schon verwendet, brechen den Lauf ab, bevor etwas geschrieben wird.

**Sicherung:** Jede Datei im alten Format, die überschrieben wird, legt genmap vorher unverändert unter `KATASTER_PATH/out_backup_metadata/<Lauf>/` ab. Gelingt das nicht, wird die Datei nicht überschrieben.

**Schutz vor Verlust:** Vor den globalen Dateien liest genmap die veröffentlichte `admin.json`. Fehlt in der neuen eine Gemeinde oder Flur (meist, weil die Fragmente dieses Kreises noch nicht veröffentlicht sind), werden sie genannt und eine eigene Frage mit Vorgabe „Nein“ gestellt. `--yes` beantwortet sie nicht; ohne Terminal ist die Antwort Nein (Fehlercode 1).

**Alles oder nichts im Wurzelverzeichnis:** Dürfen die globalen Dateien nicht geschrieben werden (Frage verneint, veröffentlichte `admin.json` nicht lesbar, Fragmente eines anderen Kreises nicht prüfbar, gemeinsame Ids), schreibt genmap auch keine `parzellen_*`, `mutterrollen_*`, `haeuserbuch_*`. Die Webseite behält so einen einheitlichen Stand; Kacheln und Fragmente werden trotzdem veröffentlicht.

| Meldung | Bedeutung und was zu tun ist |
| --- | --- |
| `Für den Kreis "…" liegen keine Metadaten-Fragmente vor …` | Nur eine Warnung: Die Kacheln werden veröffentlicht, die Metadaten dieses Kreises bleiben unverändert. `genmap metadata` ausführen und wiederholen. |
| `Die lokalen Metadaten-Fragmente des Kreises "…" sind fehlerhaft. …` | Es wurde nichts veröffentlicht. `genmap metadata` erneut ausführen. |
| `Kreis "…": die Gemeinden der Metadaten-Fragmente … unterscheiden sich von denen der Kacheln …` | Warnung: Fragmente und Kacheln stammen nicht vom selben Stand. `genmap metadata` und `publish-prepare` erneut ausführen. |
| `… der Metadaten-Index wurde(n) nicht geschrieben, weil …` | Kacheln und eigene Fragmente sind veröffentlicht, die Dateien im alten Format und der Index nicht. Die Meldung nennt den Kreis, dessen Fragmente sich nicht prüfen lassen; später wiederholen. Fehlercode 1. |
| `Diese Inhalte stehen auf der Webseite, fehlen aber in den neuen Dateien …` | Siehe „Schutz vor Verlust“ oben. Die fehlenden Kreise müssen ihre Fragmente veröffentlichen (`genmap publish <kreis>`); erst danach wiederholen. Nur Ja sagen, wenn die Inhalte wirklich von der Webseite verschwinden sollen. |
| `Achtung: bereits geschrieben wurden …` | Der Lauf hat mittendrin aufgehört, die Webseite hat einen gemischten Stand. Den Befehl bald wiederholen oder die Sicherung zurückspielen (siehe unten). |
| `Die Webseite sieht admin.json möglicherweise nicht …` | Die Daten sind veröffentlicht, aber über `SERVER_URL` kommt Falsches an. An den Betreuer weitergeben. |
| `Jemand anderes hat metadata/… gerade geändert. …` | Jemand veröffentlicht denselben Kreis. Klären und den Befehl wiederholen. |
| `Die Webseite sieht den Metadaten-Index möglicherweise nicht …` | Die Daten sind veröffentlicht, aber über `SERVER_URL` kommt Falsches an (z. B. eine HTML-Seite durch eine Umleitungsregel der Auslieferung). An den Betreuer weitergeben. |

Die Datei `tilejson.json` enthält die echte `SERVER_URL` (Mapbox GL ersetzt keinen Platzhalter); `export-tiles` behält dagegen `{{SERVER_URL}}` für den lokalen Gebrauch. Alle Mitwirkenden müssen dieselbe `SERVER_URL` eintragen (es ist die öffentliche Adresse), sonst überschreiben sie die Datei gegenseitig. Ihr Inhalt (`bounds`) ergibt sich allein aus den Kreis-Übersichten `manifests/*/manifest.json`, daher ist sie für alle gleich.

### Wenn mehrere gleichzeitig veröffentlichen

Gemeinsame Dateien (Kacheln an Kreisgrenzen, `tilejson.json`, die globalen Dateien im alten Format, der Metadaten-Index) werden nur geschrieben, wenn sie seit dem Lesen niemand verändert hat. Die Warnung `… wurde zwischenzeitlich verändert … (Versuch n von 3)` bedeutet, dass jemand anderes gerade ebenfalls veröffentlicht hat; bei Kacheln und `tilejson.json` liest genmap die Datei dann neu und verschmilzt bzw. berechnet sie selbständig erneut, es ist nichts zu tun. Bricht `genmap publish` bei einer Kachel nach drei Versuchen ab, wurden keine Daten anderer überschrieben und das Manifest nicht veröffentlicht; bricht es erst bei `tilejson.json` ab, ist das Manifest bereits veröffentlicht. In beiden Fällen einfach später `genmap publish <kreise>` erneut ausführen. Die globalen Dateien und der Index werden nach einem solchen Konflikt ebenfalls aus den Fragmenten aller Kreise neu berechnet (höchstens drei Versuche), deshalb kann jeder Mitwirkende veröffentlichen. Die Dateien je Gemeinde und die Fragmente haben nur einen Schreiber: hat sie jemand anderes gerade geändert, bricht der Lauf sofort ab. Auch `--metadata` berechnet nichts neu: es bricht bei einem Konflikt ab, ohne die Datei zu überschreiben (vorher geschriebene Dateien bleiben geschrieben). Veröffentlichen Sie Ihre Kreise möglichst in einem Aufruf und nicht mehrere Aufrufe gleichzeitig. Wie mehrere Mitwirkende gegen einen lokalen Test-Speicher geprüft werden (`S3_ENDPOINT`), beschreibt [Test: zwei Mitwirkende, zwei Datenbanken, ein Kachelset](zwei-mitwirkende-test.md).

### Das öffentliche Kachelset prüfen und einen Lauf zurücknehmen

**`genmap publish-verify`** liest alle öffentlichen Kacheln (`tilesets/kataster1826/z/x/y.pbf`) und alle Manifeste und meldet, was nicht zusammenpasst. Der Befehl schreibt nichts (kein Schreiben, kein Löschen, keine Auffrischung, keine lokale Datei) und endet mit Fehlercode 1, wenn etwas gefunden wurde. Er braucht nur Lese-Rechte und `s3:ListBucket` mit den Präfixen `tilesets/kataster1826/` und `manifests/` (beide durch die Richtlinie unten bereits erlaubt). Fremde Objekte unter `tilesets/kataster1826/` werden nur als Hinweis gemeldet und lassen den Befehl nicht fehlschlagen. Lässt sich ein Manifest nicht lesen, sind die Prüfungen auf Objekte ohne Kreis-Manifest, Ids in mehreren Manifesten und nicht aufgeführte Kacheln unvollständig, und der Befehl sagt das. Gemeldet werden Kacheln, die sich nicht dekodieren lassen, unbekannte Ebenen, doppelte `fid` in einer Kachel, Objekte, deren Gemeinde (bei der Ebene der Verwaltungseinheiten `type:id`) in keinem Manifest steht, Ids, die in zwei Manifesten stehen, Kacheln, die ein Manifest aufführt, aber nicht vorhanden sind (und umgekehrt), zu große Kacheln und ein leeres Kachelset. Jede Gruppe zeigt höchstens 20 Einträge. Ein Lesefehler (kein Zugriff, Netzwerk) bricht die Prüfung ab und wird nie als „Kachel fehlt“ gezählt.

**`genmap publish-restore <lauf> [--dry-run] [--force] [--yes]`** schreibt die gesicherten Kacheln eines Laufs (Ordner `KATASTER_PATH/out_backup/<lauf>`, z. B. `20261129-163214`) zurück. Eine Kachel wird nur angefasst, wenn die öffentliche Kachel noch genau dem entspricht, was der Lauf geschrieben hat; Kacheln, die es vor dem Lauf nicht gab, werden gelöscht. Geschrieben wird immer bedingt (nur wenn niemand die Kachel inzwischen verändert hat) und anschließend geprüft. Mit `--dry-run` wird nur der Plan gezeigt. Ohne `--yes` fragt der Befehl vor dem Schreiben einmal nach.

- `--force` hebt nur die Regel „seit dem Lauf unverändert“ auf. Die bedingte Schreibprüfung bleibt, und es werden nur Kacheln aus `run.json` angefasst. Solche Kacheln sind im Plan mit „überschrieben, obwohl seit dem Lauf verändert“ markiert.
- Fehlt der Sicherungsordner, `run.json` oder eine Sicherungsdatei (oder wurde sie verändert), bricht der Befehl ab, **bevor** etwas geschrieben wird.
- Das Löschen von Kacheln, die es vor dem Lauf nicht gab, braucht `s3:DeleteObject` auf `tilesets/kataster1826/*` (steht in der Richtlinie unten). `publish-check` prüft diese Berechtigung nicht.
- **Die Manifeste werden nicht zurückgesetzt.** Sie enthalten danach noch die Prüfsummen des zurückgenommenen Laufs, ein einfaches `genmap publish <kreise>` meldet diese Kacheln deshalb als unverändert. Nach der Behebung der Ursache `genmap publish-prepare <kreise>` und danach `genmap publish <kreise>` erneut ausführen. Die Auslieferung kann die alten Kacheln noch bis zu `TILE_CACHE_SECONDS` aus dem Zwischenspeicher liefern, Kacheln werden nicht aufgefrischt.
- Die Sicherung des **ersten** Laufs enthält nur neu angelegte Kacheln; sie zurückzunehmen löscht das gesamte öffentliche Kachelset. Der Plan nennt die Zahl der Löschungen deshalb vor der Nachfrage.

| Meldung | Bedeutung und was zu tun ist |
| --- | --- |
| `Keine Probleme gefunden: N Kacheln, M Kreise geprüft.` | Das Kachelset ist in sich stimmig. |
| `… Probleme gefunden (…)` mit Gruppen | Jede Gruppe nennt Kachel und Grund. Nichts wird automatisch repariert. Ursache klären, dann den Kreis neu vorbereiten und veröffentlichen oder einen Lauf zurücknehmen. |
| `Unerwartetes Objekt tilesets/kataster1826/…` | Eine Datei, die keine Kachel ist (z. B. ein Testobjekt). Von Hand entfernen, wenn sie nicht gebraucht wird. |
| `Im öffentlichen Speicher liegt kein Manifest …` | Es gibt nichts zu prüfen (leerer Speicher oder falsche Zugangsdaten). Der Befehl endet mit Fehlercode 1. |
| `… wurde zwischenzeitlich verändert (vermutlich veröffentlicht gerade jemand), übersprungen` | Jemand hat die Kachel während des Zurückschreibens verändert. Es wird nicht erneut versucht; prüfen, wer veröffentlicht, und den Befehl danach wiederholen. |
| `Die Sicherung ist unvollständig oder verändert, es wurde nichts zurückgeschrieben.` | Sicherungsdatei fehlt oder passt nicht mehr zu `run.json`. Den Ordner nicht ändern, Betreuer informieren. |

### Wichtig

Die Datei `.env` enthält Ihr geheimes Passwort. Sie darf **niemals** verschickt, in ein Projekt hochgeladen (commit) oder weitergegeben werden. Sie ist von Git ausgeschlossen; lassen Sie es dabei. Ist die Datei doch einmal in falsche Hände geraten, sofort den Betreuer informieren: Der Schlüssel wird dann gesperrt und ein neuer ausgestellt.

---

## Für den Betreuer

### Ein Zugang pro Person

Legen Sie in AWS (IAM) für **jede Person einen eigenen Benutzer** mit Zugangsschlüssel an. Keine geteilten Schlüssel. Hängen Sie diesem Benutzer die Richtlinie an, die `genmap publish-policy` erzeugt.

**Die Richtlinie erzeugt genmap:** `npm run genmap -- publish-policy <kreis>[,<kreis>…] > policy.json` gibt die Richtlinie für genau diese Kreise aus (ein Eintrag `manifests/<kreis>/` je Kreis). Der Befehl ruft AWS nicht auf und enthält keine Geheimnisse. Bucket und Auslieferung werden aus `AWS_PUBLIC_BUCKET` und `AWS_CLOUDFRONT_DISTRIBUTION_ID` übernommen, wenn sie gesetzt sind, sonst bleiben die Platzhalter stehen; `<ACCOUNT_ID>` ist immer zu ersetzen (die Ausgabe nennt die offenen Platzhalter).

Platzhalter:

- `<PUBLIC_BUCKET>`: Name des öffentlichen Speichers (= `AWS_PUBLIC_BUCKET`)
- `<KREIS_ID>`: Kreis-Id in Kleinbuchstaben. Der Eintrag mit `manifests/<KREIS_ID>/` ist **für jeden Kreis der Person** aufzuführen (`publish-policy` macht das).
- `<ACCOUNT_ID>`: 12-stellige AWS-Konto-Nummer
- `<DISTRIBUTION_ID>`: Kennung der CloudFront-Auslieferung (= `AWS_CLOUDFRONT_DISTRIBUTION_ID`)

Hinweise:

- **Gemeinsame Kacheln:** Veröffentlichen liest, überschreibt und löscht Kacheln, die mehrere Kreise gemeinsam haben. Die Richtlinie kann das nicht auf die eigenen Objekte einschränken. genmap sorgt selbst dafür, dass nur die Objekte des eigenen Kreises verändert werden.
- **Dateien im alten Format:** Sie liegen im Wurzelverzeichnis des Speichers (`admin.json`, `allparzellen.json`, `eigentuemer.json`, `bezeichnungen.json`, `parzellen_<gemeinde>_<flur>.json`, `mutterrollen_<gemeinde>.json`, `haeuserbuch_<gemeinde>.json`) und werden von der Webseite gelesen. `publish <kreise>` baut sie aus den Fragmenten aller Kreise zusammen, deshalb kann jeder Mitwirkende veröffentlichen. Die Richtlinie braucht dafür Lesen und Schreiben auf diesen Namen (die Muster mit `*` ersetzen rund 270 Einzeleinträge) und das Auflisten dieser Präfixe (`s3:ListBucket`, in der Bedingung enthalten). Übertragen wird nur, was sich geändert hat (Prüfsumme).
- **`tilejson.json` und das Auflisten von `manifests/`:** Die tilejson-Datei liegt unter `tilesets/kataster1826/*` und braucht keine neue Berechtigung. `publish` listet aber `manifests/` (`s3:ListBucket` mit Präfix `manifests/`, durch die Bedingung `manifests/*` bereits erlaubt), um alle Kreis-Übersichten zu lesen und daraus die `bounds` zu berechnen. Das Auffrischen der Auslieferung braucht `cloudfront:CreateInvalidation`, das `publish-check` bereits prüft.
- **Fragmente veröffentlichen:** `publish <kreise>` braucht Lesen und Schreiben auf `metadata/<kreis>/*` (eigene Kreise) und auf `metadata/index.json` (Eintrag `"Sid": "EigeneMetadatenFragmente"`). **Der Betreuer muss die neu erzeugte Richtlinie anhängen, bevor ein Mitwirkender genmap auf 0.6.0 aktualisiert** (neu: Auflisten der Dateien im alten Format), sonst scheitert der Metadaten-Schritt nach den Kacheln (Wiederholen ist dann gefahrlos). `publish-check --kreis` prüft das Auflisten der alten Dateien und das Schreibrecht auf `parzellen_` und `metadata/<kreis>/`, nicht aber jeden einzelnen Dateinamen und nicht `metadata/index.json`.
- **v2-Objekte entfernen:** genmap löscht unter `metadata/` nie etwas. Testobjekte oder nicht mehr erzeugte Dateien entfernt nur der Betreuer von Hand in der AWS-Konsole (Präfix `metadata/<kreis>/` bzw. die Datei `metadata/index.json`), ohne andere Schlüssel anzufassen.
- **Fragmente lesen (`genmap metadata-assemble --source public`):** Der Befehl listet `metadata/` (`s3:ListBucket` mit Präfix `metadata/`) und liest die Dateien darunter (`s3:GetObject` auf `metadata/*`). Beides steht in der erzeugten Richtlinie (`genmap publish-policy`); wer eine ältere Richtlinie hat, erzeugt sie neu und lässt sie vom Betreuer einspielen. Der Befehl schreibt nichts.
- **Fehlende Metadaten-Datei und `ListBucket`:** Ohne `s3:ListBucket` antwortet der Speicher auf eine Anfrage nach einer noch nicht vorhandenen Datei mit „kein Zugriff“ (403) statt „nicht vorhanden“ (404). genmap listet deshalb zuerst und fragt nur nach vorhandenen Dateien; die erzeugte Richtlinie (`genmap publish-policy`) erlaubt das Auflisten für alle benutzten Präfixe.
- **`publish --metadata` (Ersatzweg):** `genmap publish --metadata [--dry-run] [--yes]` lädt die Dateien aus `out_metadata` (erzeugt mit `genmap metadata --legacy`) so wie sie sind hoch, nur ohne Kreise (zusammen mit Kreisen wird es abgelehnt). Es hat denselben Schutz vor Verlust und dieselbe Sicherung wie oben. Nur für das Zurückspielen oder wenn die Fragmente nicht verwendet werden sollen.

### Umstieg der Webseite auf das neue Format

Solange das neue Format erprobt wird, schreibt `genmap publish <kreise>` nur `metadata/` (`v2`). Die Webseite (`dortmund1826`) liest noch die alten Dateien: Sie werden erst mit `--metadata-format=both` (oder `legacy`) aktualisiert. Die Kacheln sind davon unabhängig und immer sofort sichtbar; neue Gemeinden oder Fluren erscheinen deshalb erst nach einem solchen Lauf in Suche und Auswahl der Webseite.

1. **Umstellen:** Die Änderungen im Frontend stehen in [metadata-format-v2.md](metadata-format-v2.md), Abschnitt 7. Vor dem Umstellen müssen alle Kreise ihre Fragmente veröffentlicht haben.
2. **Prüfen:** Einen lokalen Build mit `VITE_METADATA_FORMAT=v2` gegen die veröffentlichten Daten laufen lassen (nur lesen): Suche, Parzelle, Mutterrolle, Häuserbuch, Quellen. Erst danach die neue Webseite ausliefern.
3. **Altes Format später abschalten:** Niemand verwendet mehr `--metadata-format=legacy` oder `both`. Die alten Dateien bleiben liegen, bis sie von Hand entfernt werden; genmap löscht nie Metadaten.
4. **Alte Dateien wiederherstellen:** Den vorhandenen Ordner `KATASTER_PATH/out_metadata/` umbenennen (sonst wird alles darin mit hochgeladen), einen leeren anlegen, den Inhalt von `KATASTER_PATH/out_backup_metadata/<Lauf>/` hineinkopieren und `genmap publish --metadata` ausführen. Enthält die Sicherung keine `admin.json`, bleibt die veröffentlichte unverändert. Ist der wiederhergestellte Stand älter, fragt der Schutz vor Verlust nach. Dateien, die der Lauf neu angelegt hat, bleiben liegen.

Was dabei zu wissen ist:

- Ein `v2`-Lauf aktualisiert die Fragmente. Der nächste Lauf mit `legacy`/`both` **irgendeines** Mitwirkenden trägt diesen Stand in die Webseite. `v2` heißt „dieser Lauf ändert nichts Sichtbares“, nicht „die Daten bleiben privat“. Testdaten, die nie online gehen sollen, gehören in den Test-Speicher.
- Nach einem reinen `v2`-Lauf bleiben die eigenen `parzellen_*`, `mutterrollen_*`, `haeuserbuch_*` im Wurzelverzeichnis bis zum nächsten `legacy`/`both`-Lauf älter als die Fragmente.
- In den zusammengesetzten alten Dateien ist die Reihenfolge innerhalb von `allparzellen`, `eigentuemer`, `bezeichnungen` und `parzellen_*` die der Fragmente (z. B. Artikel „1“, „10“, „2“). Das ändert nur die Reihenfolge gleichrangiger Suchtreffer. Die Reihenfolge in `admin.json` (Auswahlbaum) bleibt wie bisher.
- Die Rahmen (`bb`, `box`) haben zwei statt fünf Punkte, unbenutzte Felder (`u`, `t`, leere `i`) entfallen.
- **Prüfung ohne Änderung:** `publish-check` schreibt bewusst nichts. Die Schreibrechte werden mit einer Schreibanfrage geprüft, die an einer Bedingung scheitern muss (`.publish-check` in den eigenen Ordnern), und die Berechtigung für die Auffrischung mit einer absichtlich ungültigen Anfrage.
- **Nur teilweise verifiziert:** Gegen das echte AWS wurde bisher nur der Fall „alle Berechtigungen vorhanden“ geprüft, am 07.12.2026 auch mit dem ersten eingeschränkten Zugang (Kreis Wiedenbrück); die Fälle mit fehlenden Berechtigungen und falschen Schlüsseln stehen noch aus. Dass der Speicher die Bedingung der Schreibprüfung beachtet (sonst entsteht eine leere Datei `.publish-check`), dass CloudFront erst die Berechtigung und dann den Pfad prüft, und die Meldungen bei fehlenden Berechtigungen müssen mit dem ersten eingeschränkten Zugang (Epic 3) bestätigt werden. Die Berechtigung zum Löschen (`s3:DeleteObject`) wird nicht geprüft, weil das nicht ohne Änderung geht.
- **Kein zweiter Speicher:** Es ist nichts weiter in AWS anzulegen.

### Einen eingeschränkten Zugang prüfen

Bevor ein Zugang weitergegeben wird, sollte einmal geprüft werden, dass `publish-check` jede fehlende Berechtigung richtig meldet. Die Prüfung läuft gegen das echte AWS, schreibt aber nichts (siehe „Prüfung ohne Änderung“ oben).

1. Richtlinie erzeugen: `npm run genmap -- publish-policy <kreis> > policy.json`, `<ACCOUNT_ID>` ersetzen. In Windows PowerShell 5.1 schreibt `>` die Datei als UTF-16 bzw. mit BOM, was der JSON-Editor von IAM ablehnen kann; dort stattdessen in `cmd` ausführen oder mit PowerShell 7 `| Set-Content -Encoding utf8NoBOM policy.json` verwenden.
2. Drei Abwandlungen davon anlegen (Kopien der Datei, je eine Änderung):
   - (c1) ohne den Eintrag mit `"Sid": "AuslieferungAuffrischen"`,
   - (c2) im Eintrag `"Sid": "EigeneKreisUebersicht"` ohne `s3:PutObject`,
   - (c3) im Eintrag `"Sid": "KachelsetLesenSchreibenLoeschen"` ohne `s3:PutObject`.
3. In der AWS-Konsole (IAM) den Benutzer anlegen (z. B. `genmap-<kreis>`), die unveränderte Richtlinie als Inline-Richtlinie (Berechtigungen hinzufügen → Inline-Richtlinie erstellen, Editor auf JSON) anhängen und einen Zugangsschlüssel erzeugen.
4. In einem eigenen Ordner eine Kopie der `.env` anlegen, in der nur `AWS_ACCESS_KEY_ID` und `AWS_SECRET_ACCESS_KEY` durch die des neuen Benutzers ersetzt sind. Im Computer darf kein `AWS_…` gesetzt sein. In diesem Ordner `node <genmap>/dist/cli.js publish-check --kreis <kreis>` ausführen, für jeden Fall einmal:

| Fall | Erwartete Meldung (nur der Fall „unveränderte Richtlinie“ wurde am 07.12.2026 beobachtet) |
| --- | --- |
| (a) Zugangsschlüssel falsch (z. B. `AKIA` und 16 zufällige Zeichen) | erwartet, noch nicht beobachtet: `Der Zugangsschlüssel (AWS_ACCESS_KEY_ID) ist unbekannt oder wurde gelöscht.` |
| (b) richtiger Zugangsschlüssel, falsches Passwort | erwartet, noch nicht beobachtet: `Das geheime Passwort (AWS_SECRET_ACCESS_KEY) passt nicht zum Zugangsschlüssel.` |
| (c1) Richtlinie ohne `AuslieferungAuffrischen` | nur `✖ Auffrischen der Auslieferung (CloudFront): Es fehlt die Berechtigung: …`, alles andere ✔, Fehlercode 1 |
| (c2) `EigeneKreisUebersicht` ohne `s3:PutObject` | nur `✖ Schreiben der Kreis-Übersicht <kreis>: Es fehlt die Berechtigung: …`, alles andere ✔, Fehlercode 1 |
| (c3) `KachelsetLesenSchreibenLoeschen` ohne `s3:PutObject` | nur `✖ Schreiben im öffentlichen Kachelset: Es fehlt die Berechtigung: …`, alles andere ✔, Fehlercode 1 |
| unveränderte Richtlinie | alles ✔, `Alles in Ordnung: Veröffentlichen ist möglich.` |

Zwischen den Fällen die Inline-Richtlinie in der Konsole austauschen. Änderungen in IAM wirken erst nach einigen Sekunden; sieht ein Ergebnis nach dem vorherigen Fall aus, kurz warten und noch einmal prüfen.

5. Danach mit dem eigenen Zugang nachsehen, dass nichts verändert wurde: unter `tilesets/kataster1826/.publish-check` und `manifests/<kreis>/.publish-check` liegt keine Datei, und in CloudFront ist seit Beginn der Prüfung keine Auffrischung (Invalidation) entstanden.
6. Zum Schluss die **unveränderte** Richtlinie wieder anhängen und `publish-check` noch einmal ausführen: alles ✔. Weil der Schlüssel beim Prüfen auf dem eigenen Rechner lag, kann es sinnvoll sein, vor der Weitergabe einen neuen Schlüssel zu erzeugen und den alten zu löschen.

### Rotation (einmalig, manuell)

Die alten Skripte auf dem Server (VPS) enthalten Schlüssel und Passwörter im Klartext. Solange diese nicht erneuert sind, gelten sie als kompromittiert. Bitte abhaken und das Datum eintragen:

- [ ] AWS-Zugangsschlüssel aus den alten Upload-Skripten erneuert: neuen Schlüssel anlegen, in den Skripten auf dem VPS ersetzen, alten Schlüssel deaktivieren und löschen. Datum: ________
- [ ] Mapbox-Tokens erneuert (geheime und öffentliche, die die alten Skripte verwenden). Datum: ________
- [ ] Passwort der PostGIS-Datenbank geändert (kommt in den alten Skripten vor), auch in der `.env` aller Beteiligten. Datum: ________
- [ ] Alte Schlüssel im Verlauf der VPS-Skripte entfernt. Datum: ________
