# Ihre Kreise veröffentlichen: Schritt für Schritt

Diese Anleitung ist für alle, die ihre eigenen Kreise auf der gemeinsamen Karte veröffentlichen, ohne technisches Vorwissen. Sie brauchen nur die Datei `.env` (vom Betreuer vorbereitet) und ein Terminal. Genaue Hintergründe stehen in [Zugang zum Veröffentlichen](publishing-access.md); hier steht nur der Weg.

Die Karte im Internet gehört allen Mitwirkenden gemeinsam. Sie veröffentlichen **nur Ihre eigenen Kreise**; die der anderen bleiben unberührt. Vor dem Überschreiben legt genmap eine Sicherung der ersetzten Kacheln auf Ihrem Rechner ab; damit kann der Betreuer einen Lauf bei Bedarf zurücknehmen.

## Die Regel: immer nur eine Kreis-Liste auf einmal

**Starten Sie immer nur einen `genmap publish`-Aufruf zur gleichen Zeit, und nur dann, wenn gerade kein anderer Mitwirkender veröffentlicht.** Fragen Sie im Zweifel kurz per Telefon oder Chat nach. Grund: An den Kreisgrenzen teilen sich benachbarte Kreise dieselben Kacheln (die kleinen Kartenstücke), und diese werden dann gemeinsam beschrieben.

Mehrere Kreise von Ihnen veröffentlichen Sie in **einem** Aufruf: `publish kreis1,kreis2`.

Ein abgebrochener Lauf (Fenster geschlossen, Internet weg) lässt sich gefahrlos wiederholen: Starten Sie den Befehl einfach noch einmal, genmap setzt dann dort fort, wo es aufgehört hat. Erscheint die Meldung `… wurde zwischenzeitlich verändert … (Versuch n von 3)`, veröffentlicht gerade jemand anderes; genmap versucht es selbst noch einmal, Sie müssen nichts tun.

## Einmal einrichten

1. **`.env` ausfüllen.** Die Datei `.env` liegt im genmap-Ordner (dort, wo auch `package.json` liegt). Der Betreuer nennt Ihnen sechs Werte, dazu kommt die Liste Ihrer Kreise; die Zeilen sehen so aus (**keine Anführungszeichen, keine Leerzeichen** um das `=`):

   ```
   AWS_ACCESS_KEY_ID=AKIA…
   AWS_SECRET_ACCESS_KEY=…
   AWS_REGION=eu-central-1
   AWS_PUBLIC_BUCKET=…
   AWS_CLOUDFRONT_DISTRIBUTION_ID=…
   SERVER_URL=https://…
   OWNED_KREISE=dortmund,koeln
   ```

   Die letzte Zeile (`OWNED_KREISE`) ist freiwillig und nennt Ihre eigenen Kreise (kommagetrennt); genmap fragt dann nach, bevor es einen fremden Kreis anfasst. Was die Werte bedeuten, steht in [Zugang zum Veröffentlichen](publishing-access.md).

2. **Terminal öffnen** und in den genmap-Ordner wechseln. Jeder Befehl unten beginnt mit `npm run genmap --`.

3. **Programm bauen** (nur beim ersten Mal und nach jeder Aktualisierung von genmap): `npm run build`.

Der Befehl `genmap generate` (bzw. `genmap metadata`) muss für Ihre Kreise schon gelaufen sein, sonst kann Schritt 2 keinen Beitrag erzeugen. Dann erscheint: `Tile-Tabellen fehlen; bitte "genmap generate" oder "genmap metadata" ausführen`.

## Schritt 1: Zugang prüfen

```
npm run genmap -- publish-check --kreis dortmund
```

Das verändert nichts. Bei Erfolg endet die Ausgabe so:

```
ℹ Zugangsschlüssel: AKIA…ABCD
ℹ Region: eu-central-1
ℹ Eigene Kreise (OWNED_KREISE): dortmund
✔ Lesen im öffentlichen Kachelset
✔ Lesen von Dateien im öffentlichen Kachelset
✔ Schreiben im öffentlichen Kachelset
✔ Schreiben der Kreis-Übersicht dortmund
✔ Schreiben der Metadaten-Fragmente dortmund
✔ Auffrischen der Auslieferung (CloudFront)
✔ Alles in Ordnung: Veröffentlichen ist möglich.
```

Prüfen Sie, ob die letzten vier Zeichen des Zugangsschlüssels zu Ihrem passen. „CloudFront“ ist der Dienst, der die Karte im Internet ausliefert; Sie müssen ihn nicht kennen. Bei einem Fehler steht vorn ein `✖` und der Grund, zum Beispiel:

```
✖ Für das Veröffentlichen fehlen Einträge in der .env-Datei: AWS_REGION
```

(„Kreis-Übersicht“ nennt genmap eine kleine Datei, die auflistet, welche Gemeinden und Kacheln Ihr Kreis enthält; in anderen Meldungen heißt sie „Manifest“.)

## Schritt 2: Beitrag erzeugen

Nach jeder Änderung an Ihren Daten zuerst die Metadaten erzeugen:

```
npm run genmap -- metadata
```

Das schreibt nur auf Ihrem Computer, unter anderem die **Metadaten-Fragmente** Ihrer Kreise im Ordner `out_metadata_kreise` (Listen der Gemeinden, Parzellen, Eigentümer usw., je Kreis). `genmap generate <gemeinde>` allein erneuert sie nicht. Danach die Kacheln erzeugen:

```
npm run genmap -- publish-prepare dortmund
```

Das arbeitet **nur auf Ihrem Computer** und veröffentlicht nichts. Es erzeugt die Kacheln Ihres Kreises im Ordner `out_kreise` (unter `KATASTER_PATH`) und kann einige Minuten dauern. Am Ende steht je Kreis eine Zeile wie `Kreis dortmund: Kacheln gesamt: 4364, … MB gzip, … Gemeinden, … s` und `Warnungen: 0, Fehler: 0`. Wiederholen Sie diesen Schritt nach jeder Änderung an Ihren Daten.

## Schritt 3: Probelauf

```
npm run genmap -- publish dortmund --dry-run
```

Es wird nichts geschrieben. Sie sehen, was ein echter Lauf tun würde:

```
Kreis dortmund
neu: 0, geändert: 0, unverändert: 4364, entfernt: 0
tilejson: geändert
Metadaten-Fragmente Kreis dortmund: neu: 0, geändert: 2, unverändert: 322, nicht mehr erzeugt: 0
geändert metadata/dortmund/eigentuemer.json
geändert metadata/dortmund/manifest.json
…
Metadaten-Index (metadata/index.json): unverändert
✔ Trockenlauf beendet, es wurde nichts geschrieben.
```

So lesen Sie das: **neu** sind Kacheln, die es online noch nicht gibt, **geändert** solche, die sich gegenüber dem Stand online unterscheiden, **unverändert** bleiben unberührt, **entfernt** werden gelöscht. Fragen Sie sich: „Passt das zu dem, was ich geändert habe?“ Eine sehr große Zahl bei „geändert“ oder „entfernt“, die Sie nicht erwarten, ist ein Grund, **nicht** weiterzumachen und den Betreuer zu fragen. `tilejson` ist die Beschreibungsdatei der Karte; sie wird bei jeder Veröffentlichung neu berechnet.

Die Zeilen zu den **Metadaten-Fragmenten** lesen sich genauso. **nicht mehr erzeugt** sind Dateien, die online liegen, die Sie aber nicht mehr erzeugen; genmap löscht sie nie. Der **Metadaten-Index** ist die gemeinsame Liste aller veröffentlichten Kreise.

Direkt davor prüft genmap, ob Ihre Kreise Ids mit anderen Kreisen teilen (`✔ Keine Id-Konflikte mit anderen Kreisen …`).

## Schritt 4: Veröffentlichen

```
npm run genmap -- publish dortmund
```

genmap zeigt den Plan der Kacheln wie im Probelauf (die Zeilen zu den Metadaten folgen erst nach den Kacheln) und fragt: **„Diesen Plan jetzt in die öffentlichen Kacheln schreiben?“** Nur eine ausdrückliche Zustimmung (Ja/Yes) schreibt; jede andere Antwort bricht ab, ohne etwas zu verändern. (`--yes` überspringt die Frage; das ist nur für automatische Abläufe gedacht.)

Haben sich Ihre Metadaten geändert, fragt genmap nach den Kacheln **ein zweites Mal**: **„Diese Metadaten-Fragmente und den Index jetzt veröffentlichen?“** Ein Nein lässt nur die Metadaten aus, die Kacheln bleiben veröffentlicht.

**Die Metadaten-Dateien, die die Webseite heute liest, bleiben dabei unverändert.** Neue Gemeinden oder Fluren erscheinen deshalb auf der Karte, aber noch nicht in Suche und Auswahl. Nur wenn der Betreuer es ausdrücklich sagt, hängen Sie `--metadata-format=both` an:

```
npm run genmap -- publish dortmund --metadata-format=both
```

Dann lautet die zweite Frage **„Achtung: dabei werden Dateien überschrieben, die die Live-Webseite liest. … jetzt veröffentlichen?“** Vorher legt genmap von jeder Datei, die es überschreibt, eine Sicherung unter `out_backup_metadata` (in `KATASTER_PATH`) an und nennt am Ende den Ordner.

**Kommt die Frage „Diese Inhalte wirklich von der Webseite entfernen?“, antworten Sie mit Nein** (das ist die Vorgabe) und fragen Sie den Betreuer. Sie bedeutet, dass Gemeinden oder Fluren von der Webseite verschwinden würden, meist weil ein anderer Kreis seine Metadaten noch nicht veröffentlicht hat. Bei Nein ändert genmap keine der Dateien, die die Webseite liest; Kacheln und Fragmente sind trotzdem veröffentlicht.

Danach schreibt genmap zuerst die Kacheln, dann Ihre Kreis-Übersicht, dann die Beschreibungsdatei `tilejson`, dann die Metadaten, frischt die Auslieferung auf und prüft zum Schluss, ob die Webseite das Ergebnis sieht. `--metadata` brauchen Sie nicht.

## Die Zusammenfassung lesen

| Zeile | Bedeutung |
| --- | --- |
| `✔ Veröffentlicht: 0 Kacheln neu, 12 ersetzt, 0 gelöscht, 4352 unverändert; Manifest geschrieben für: dortmund` | **Erfolg.** Ihr Kreis ist online. |
| `ℹ Sicherung der ersetzten Kacheln: … (bleibt bestehen, bis Sie den Ordner löschen)` | Die alten Kacheln liegen bei Ihnen; der Betreuer kann damit den Lauf zurücknehmen. Ordner nicht löschen, bevor die Karte geprüft ist. |
| `✔ Die Webseite sieht das Kachelset: …` | **Erfolg.** Die Karte im Internet zeigt den neuen Stand. |
| `⚠ Die tilejson-Datei ist erreichbar, zeigt aber noch den alten Inhalt …` | Nur eine Warnung: Die Auslieferung braucht ein paar Minuten. Danach den Befehl noch einmal ausführen (es wird nichts doppelt geschrieben, nur geprüft). |
| `✔ Metadaten: 6 Dateien veröffentlicht (einschließlich Index)` (mit `both` steht dabei, wie viele im alten Format sind) | **Erfolg.** Ihre Metadaten sind online. |
| `ℹ Sicherung der überschriebenen Dateien im alten Format: …` (nur mit `both`) | Die alten Dateien liegen bei Ihnen. Ordner nicht löschen, bevor die Webseite geprüft ist. |
| `✔ Die Webseite sieht die neue admin.json: …` (nur mit `both`) | **Erfolg.** |
| `✔ Metadaten: nichts zu veröffentlichen, alles ist aktuell` | **Erfolg.** Es gab keine Änderung. |
| `⚠ Der Metadaten-Index lässt sich derzeit nicht berechnen, weil …` (mit `both` auch die globalen Dateien) | Wie in der nächsten Zeile. |
| `⚠ Die globalen Dateien im alten Format und der Metadaten-Index lassen sich derzeit nicht berechnen, weil …` | Ein anderer Kreis lässt sich gerade nicht prüfen. Ihre Kacheln und Fragmente können trotzdem veröffentlicht werden; später wiederholen. |
| `⚠ Für den Kreis "…" liegen keine Metadaten-Fragmente vor …` | Nur die Kacheln werden veröffentlicht. `npm run genmap -- metadata` ausführen und den Befehl wiederholen. |
| `✖ Die globalen Dateien im alten Format und der Metadaten-Index wurden nicht geschrieben, weil …` | Ihre Kacheln und Fragmente sind online. Vermutlich veröffentlicht der genannte Kreis gerade; später wiederholen. Bleibt es dabei, den Betreuer fragen. |
| `✔ Die Webseite sieht den Metadaten-Index: …` | **Erfolg.** |
| `✖ …` | **Fehler.** Siehe unten. |

Alle weiteren Meldungen erklärt [Zugang zum Veröffentlichen](publishing-access.md).

## Die fünf wahrscheinlichsten Fehler

1. **`Für das Veröffentlichen fehlen Einträge in der .env-Datei: …`**: Eine Zeile fehlt oder ist leer, meist ein Tippfehler. Die genannten Zeilen in `.env` eintragen, speichern, `publish-check` wiederholen.
2. **`Der Zugangsschlüssel (AWS_ACCESS_KEY_ID) ist unbekannt …`** oder **`Das geheime Passwort (AWS_SECRET_ACCESS_KEY) passt nicht …`**: Der Zugang wird nicht angenommen. Meist wurde ein Wert falsch kopiert (Leerzeichen am Ende, Anführungszeichen). Genau so eintragen, wie Sie ihn erhalten haben; hilft das nicht, den Betreuer fragen.
3. **`Es wurde nichts veröffentlicht: … Id-Konflikt(e) mit anderen Kreisen.`**: Ihr Kreis verwendet eine Kennung, die schon ein anderer Kreis hat. Es wurde nichts veröffentlicht. Die letzte Zeile der Meldung sagt, was zu tun ist; ändern Sie nichts auf eigene Faust und wiederholen Sie den Befehl erst, wenn der Konflikt geklärt ist. Im Zweifel die Meldung an den Betreuer weitergeben.
4. **`Für den Kreis "…" gibt es keinen Beitrag in …`** oder **`Der Beitrag von Kreis "…" stimmt nicht mehr mit seiner manifest.json überein …`**: Der Beitrag fehlt oder ist veraltet. `npm run genmap -- publish-prepare <ihr-kreis>` erneut ausführen, dann den Befehl wiederholen.
5. **`Die Kachel … wurde während des Schreibens 3 Mal von jemand anderem verändert …`** (oder `Die Datei tilejson.json wurde …`): Jemand anderes veröffentlicht gerade. Kurz warten (nachfragen) und den Befehl wiederholen; genmap setzt dort fort, wo es aufgehört hat.

**Weitere Fehler:** Meldung **samt Klammer am Ende** an den Betreuer weitergeben (mit `--verbose` am Befehl gibt es mehr Details). Auch die Meldungen, die mit „Bitte den Betreuer informieren“ enden, gehören dorthin.

## Wen fragen

Bei jeder Unsicherheit: den **Betreuer**. Fragen Sie lieber einmal zu viel, bevor Sie Schritt 4 ausführen.
