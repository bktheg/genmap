# Test: zwei Mitwirkende, zwei Datenbanken, ein Kachelset

## Was der Test zeigt

Zwei Mitwirkende mit getrennten Datenbanken (A hat nur Kreis `dortmund`, B nur Kreis `bochum`) veröffentlichen nacheinander in einen Test-Speicher, einmal A vor B und einmal B vor A. Das Ergebnis muss Byte für Byte dasselbe sein wie das Veröffentlichen beider Kreise aus einer Datenbank in einem Aufruf. Damit ist belegt, dass die Kacheln eines Kreises nur von seinen eigenen Daten abhängen (AD-2, AD-4), dass das Verschmelzen unabhängig von der Reihenfolge immer dieselben Bytes ergibt (AD-5) und dass ein erneutes Veröffentlichen ohne Änderung nichts hochlädt (AD-15).

Der Test läuft vollständig lokal: gegen S3Mock (ein S3-kompatibler Test-Speicher in einem Container) und gegen drei Kopien der lokalen Datenbank. Der echte Speicher, CloudFront und die Webseite werden nie angesprochen. Die Werte aus der `.env` für AWS werden nicht gelesen. Aus der `.env` nimmt der Test nur `PGUSER`, `PGPASSWORD`, `PGHOST`, `PGPORT` und `KATASTER_PATH`, und das auch nur, wenn sie nicht schon im Computer gesetzt sind.

Die Metadaten gehören nicht zum Test: verglichen werden nur Kacheln und Kreis-Übersichten. `publish <kreise>` baut die Metadaten-Dateien aus den Fragmenten aller Kreise zusammen, das prüfen die Tests in `src/test/`.

## Was der Test im Einzelnen tut

1. Er prüft, dass `S3_ENDPOINT` nicht auf AWS zeigt und dass die drei Test-Datenbanken vorhanden sind.
2. Er prüft, dass die drei Datenbanken aus demselben Stand stammen. Dafür bildet er je Kreis und Tabelle eine Prüfsumme über alle Zeilen.
3. Er löscht in `genmap_test_a` alle Zeilen von `bochum` und in `genmap_test_b` alle Zeilen von `dortmund`: in den sieben Tabellen `kataster_tile_*` sowie in `kataster_metadata_gemeinden` und `kataster_metadata_buergermeistereien`. Danach prüft er, dass in A nichts von `bochum` und in B nichts von `dortmund` übrig ist. Das Löschen ist gewollt: Würde ein Beitrag heimlich Daten des Nachbarkreises benutzen, fiele das so auf. Gelöscht wird nur in Datenbanken, deren Name mit `genmap_test_` beginnt. `genmap_test_ab` bleibt unverändert.
4. Er startet für A, B und AB je einen eigenen `genmap`-Prozess, wie auf einem eigenen Rechner: eigener Arbeitsordner ohne `.env`, eigenes `KATASTER_PATH` in einem temporären Ordner (nur mit Kopien von `admin/` und `kulturarten.xlsx` sowie einem leeren Ordner `flurbücher`, die genmap beim Start liest), eigene Datenbank und eigenes `OWNED_KREISE`. Ihre echten Ordner `out_kreise` und `out_backup` bleiben unberührt.
5. `publish-prepare` für A (`dortmund`), B (`bochum`) und AB (`dortmund,bochum`), parallel und nur einmal.
6. Drei Szenarien, je in einem eigenen Bucket des Test-Speichers:
   - `genmap-two-contributors-ab`: AB veröffentlicht `dortmund,bochum` in einem Aufruf (Vergleich).
   - `genmap-two-contributors-a-b`: erst A, dann B.
   - `genmap-two-contributors-b-a`: erst B, dann A.

   Nach jedem Szenario liest der Test alle Objekte unter `tilesets/kataster1826/` und `manifests/` und vergleicht deren Prüfsummen mit dem Vergleich. Bei einem Unterschied nennt er die ersten zehn Objekte und bei Kacheln die Ebenen und Objekte, die sich unterscheiden.
7. Nach A→B und nach B→A: Erneutes `publish-prepare dortmund` und `publish dortmund` bei A sowie `publish bochum` bei B. Dabei darf kein Objekt geschrieben werden: gleiche Schlüssel, gleicher ETag, gleiche Änderungszeit. Die Ausgabe muss `0 Kacheln neu, 0 ersetzt, 0 gelöscht` und `Manifest geschrieben für: keinen Kreis (unverändert)` melden.
8. Grenzkachel: Von den Kacheln, die in beiden Manifesten stehen, nimmt der Test die mit der höchsten Zoomstufe. Sie muss Gemeinden beider Kreise enthalten und genau die Objekte beider Beiträge.

Der zweite Mitwirkende muss jeweils `Keine Id-Konflikte mit anderen Kreisen (1 andere(s) Manifest gelesen)` melden. Das ist die Id-Konflikt-Prüfung aus Story 3.2 mit zwei echten Kreisen.

## Voraussetzungen

### Podman und S3Mock

MinIO-Abbilder lassen sich nicht mehr herunterladen, deshalb wird S3Mock verwendet. Unter Windows mit Podman:

```
podman machine init        # nur beim ersten Mal
podman machine start
podman run -d --name genmap-s3mock -p 9090:9090 docker.io/adobe/s3mock:latest
```

Der Test wurde mit der Version `latest` vom 05.12.2026 geprüft. Verhält sich ein neueres Abbild anders (z. B. bei bedingten Schreibzugriffen), die damals verwendete Version festlegen.

S3Mock nimmt beliebige Zugangsdaten an (z. B. `test`/`test`) und legt fehlende Buckets an. Die Buckets bleiben nach dem Test bestehen und werden beim nächsten Lauf geleert (nur `tilesets/kataster1826/` und `manifests/`). Ein anderer Bucket-Name ist über `S3_TEST_BUCKET` möglich (Präfix, daran werden `-ab`, `-a-b` und `-b-a` gehängt).

### Die drei Test-Datenbanken (von Hand anlegen)

Der Benutzer `gis` darf keine Datenbanken anlegen, und der Test legt nie selbst welche an oder löscht sie. Legen Sie die drei Kopien als Superuser an, **alle in einem Zug**, damit sie aus demselben Stand stammen:

1. QGIS und `genmap preview` schließen. Mit `pdo` darf keine Sitzung verbunden sein, sonst meldet PostgreSQL „source database "pdo" is being accessed by other users“.
2. `psql -U postgres` und dann:

```sql
CREATE DATABASE genmap_test_ab TEMPLATE pdo OWNER gis;
CREATE DATABASE genmap_test_a TEMPLATE pdo OWNER gis;
CREATE DATABASE genmap_test_b TEMPLATE pdo OWNER gis;
```

`TEMPLATE` übernimmt auch PostGIS. `OWNER gis` ist nötig, damit der Test als `gis` Zeilen löschen darf.

Ohne Vorlage (wenn sich die Verbindungen zu `pdo` nicht schließen lassen) geht es auch mit einer Sicherung. Dazu muss PostGIS in der neuen Datenbank installierbar sein:

```
createdb -U postgres -O gis genmap_test_ab
psql -U postgres -d genmap_test_ab -c "CREATE EXTENSION postgis"
pg_dump -U gis pdo | psql -U gis genmap_test_ab
```

Dasselbe gilt für `genmap_test_a` und `genmap_test_b`, und zwar ohne dass sich `pdo` zwischendurch ändert.

**Nach Änderungen an den Daten** (neue Gemeinden, neu berechnete Kacheln) alle drei löschen und neu anlegen. Stammen die Kopien aus unterschiedlichen Ständen, bricht der Test mit einem entsprechenden Hinweis ab, bevor er etwas löscht.

```sql
-- WITH (FORCE) braucht PostgreSQL 13 oder neuer; sonst vorher die Verbindungen mit pg_terminate_backend beenden
DROP DATABASE genmap_test_ab WITH (FORCE);
DROP DATABASE genmap_test_a WITH (FORCE);
DROP DATABASE genmap_test_b WITH (FORCE);
```

Fehlt eine der drei Datenbanken, bricht der Test ab und zeigt die Befehle zum Anlegen an.

## Test ausführen

Vorher einmal `npm run build`, denn der Test startet `dist/cli.js`. Der Test läuft nur, wenn `S3_ENDPOINT` **und** `GENMAP_TWO_DB_TEST=1` gesetzt sind. Ein einfaches `npm test` (auch mit nur `S3_ENDPOINT`, wie für den Test aus Story 3.3) überspringt ihn.

Bash (Git Bash): Die Werte gelten nur für diesen einen Befehl.

```
S3_ENDPOINT=http://localhost:9090 GENMAP_TWO_DB_TEST=1 npx mocha -r ts-node/register src/test/twoContributors.spec.cjs
```

Die echten `AWS_*`-Werte Ihres Rechners bleiben unberührt: Der Test liest sie nie. Er und die gestarteten `genmap`-Prozesse verwenden immer feste Test-Schlüssel (`test`/`test`, oder `S3_TEST_ACCESS_KEY_ID` und `S3_TEST_SECRET_ACCESS_KEY`, falls der Test-Speicher echte Schlüssel verlangt).

PowerShell: Hier bleiben gesetzte Werte in der Sitzung. Entfernen Sie `S3_ENDPOINT` deshalb danach wieder, damit es später nicht das echte Veröffentlichen auf den Test-Speicher umleitet.

```
$env:S3_ENDPOINT = 'http://localhost:9090'
$env:GENMAP_TWO_DB_TEST = '1'
npx mocha -r ts-node/register src/test/twoContributors.spec.cjs
Remove-Item Env:S3_ENDPOINT, Env:GENMAP_TWO_DB_TEST
```

## Was die Ausgabe zeigt und wie lange es dauert

Der Test schreibt unter anderem diese Zeilen:

- wie viele Zeilen in A und B gelöscht wurden,
- wie lange `publish-prepare` gedauert hat,
- die Zahl der Objekte und Kacheln je Bucket,
- welche Id-Konflikt-Prüfung wie viele andere Manifeste gelesen hat,
- die Grenzkachel mit den Gemeinden beider Kreise und den Verwaltungsgrenzen in ihr,
- die Gesamtdauer.

Vier grüne Häkchen bedeuten, dass alles übereinstimmt. Der Test dauert etwa 20 bis 25 Minuten (gemessen am 05.12.2026: 22 Minuten, rund 4400 Objekte je Bucket). Die meiste Zeit kosten das Rendern von `dortmund`, das insgesamt viermal läuft (in A, in AB und bei den beiden erneuten Läufen von A), und das Lesen und Schreiben aller Kacheln im Test-Speicher. Die Warnung `@smithy/node-http-handler - [WARN] a request has exceeded the configured 30000 ms requestTimeout` kann bei S3Mock vorkommen; sie ist harmlos, solange der Test grün ist. Jeder einzelne `genmap`-Aufruf wird nach 10 Minuten abgebrochen.

Bei einem Fehler zeigt der Test die letzten 40 Zeilen der Ausgabe des betroffenen `genmap`-Aufrufs. Jede Zeile beginnt mit `[A]`, `[B]` oder `[AB]`.

## Aufräumen

```
podman rm -f genmap-s3mock
```

Die temporären Ordner entfernt der Test selbst. Die Test-Datenbanken bleiben bestehen, bis Sie sie mit den `DROP DATABASE`-Befehlen oben löschen. Ein neuer Lauf auf denselben Datenbanken ist ohne Neuanlegen möglich, denn das Löschen der Zeilen ist beim zweiten Mal wirkungslos.

## Der eingeschränkte Zugang gegen das echte AWS

Dieser Teil läuft nicht automatisch. Er ist unter [Zugang zum Veröffentlichen, „Einen eingeschränkten Zugang prüfen“](publishing-access.md#einen-eingeschränkten-zugang-prüfen) beschrieben.
