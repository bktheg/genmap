---
title: 'Export Unterflächen mit abweichendem Eigentümer für Parzellen'
type: 'feature'
created: '2026-09-16'
status: 'done'
context: []
baseline_commit: '7d16846f739aec1c46e0fb2c34e7fc6c41ffb133'
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** `flurbuchReader.ts` erkennt bereits Flurbuch-Zeilen mit abweichendem Eigentümer (`Parzelle.subrows`, typischerweise ein Haus mit anderem Besitzer als die Parzelle) und schließt sie von der Flächen-/Klassen-Summierung aus, aber diese Information geht danach verloren — sie wird weder in die `auto/*.json`-Dateien geschrieben noch beim Einlesen oder in den UI-Metadaten wieder sichtbar.

**Approach:** Diese Unterzeilen werden als `subareas`-Attribut (Array, ohne eigene Geometrie) durch die gesamte Kette exportiert: `autoLayerGenerator.ts` schreibt sie in die `auto/*.json`, `parzellenReader.ts` liest sie ins In-Memory-Modell, und `mapGenerator.generateMetadata` reicht die pro Gemeinde einmalig geladene `ParzellenRegistry` an `mapReader.readParzellen` weiter, damit `metadataJsonWriter.writeMetadataParzellen` sie als neues Attribut in die UI-JSON (`parzellen_<gemeinde>_<flur>.json`) schreibt.

## Boundaries & Constraints

**Always:**
- Eine Unterfläche entsteht nur aus `flurbuchReader.Parzelle.subrows`-Einträgen mit `subrow.owner != null && subrow.owner != entry.owner` (identische Logik wie der bestehende Summierungs-Ausschluss in `flurbuchReader.ts`).
- Jede Unterfläche trägt: Eigentümer, Mutterrolle-Nr (aus der Unterzeile, kann von der Hauptzeile abweichen), Art/`typPlain`, Klasse, Fläche (`areaTaxable+areaNonTaxable`, als String), Reinertrag (als String oder `null`).
- `subareas` ist immer ein Array (leer, wenn keine Unterflächen vorhanden sind) — in `auto/*.json`, im In-Memory-Modell und in der UI-JSON.
- In der UI-JSON wird Reinertrag pro Unterfläche genauso wie beim Parzellen-Reinertrag über `gemeinde.isExportReinertrag()` gefiltert (auf `null` gesetzt, wenn nicht exportierbar).
- Keine Geometrie/Punkte für Unterflächen — rein attributive Zusatzinfo zur Elternparzelle.

**Ask First:** Keine bekannten offenen Entscheidungen.

**Never:** Keine Änderung an Changesets (`JsonChangeAdd`)/Urkataster-Override-Mechanismus — Unterflächen werden dort nicht unterstützt. Keine Änderung an der PostGIS-Geometrieberechnung.

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| Parzelle ohne abweichende Unterzeile | `flurbuchReader.loadEntry(...)` liefert `subrows` nur mit gleichem Owner (oder keine subrows) | `subareas: []` in allen 3 JSONs | N/A |
| Eine abweichende Unterzeile (Haus) | `subrows` enthält 1 Zeile mit `owner != entry.owner` | `subareas` enthält 1 Objekt mit Eigentümer/Mutterrolle/Art/Klasse/Fläche/Reinertrag | N/A |
| Mehrere abweichende Unterzeilen | `subrows` enthält 2+ Zeilen mit unterschiedlichem, von `entry.owner` abweichendem Owner | `subareas` enthält je ein Objekt pro Unterzeile, Reihenfolge wie im Flurbuch | N/A |
| Flurbuch-Eintrag fehlt für Parzelle | `flurbuchReader.loadEntry(...)` liefert `null`/`undefined` | `subareas: []`, kein Fehler | Bestehende Warnung in `autoLayerGenerator` bleibt unverändert |
| Reinertrag nicht exportierbar | `gemeinde.isExportReinertrag() == false` | `r` der Unterfläche in UI-JSON ist `null`, andere Felder bleiben gefüllt | N/A |

</frozen-after-approval>

## Code Map

- `src/services/map/kataster/parzellenReader.ts` -- `JsonSubArea`/`SubArea`-Typen definieren, `JsonParzelle.subareas` ergänzen, `parseJsonSubareas` beim Einlesen aufrufen, `Parzelle.subareas` Feld
- `src/services/map/kataster/parzellenRegistry.ts` -- `Parzelle.subareas` Feld + `export()` um `subareas` erweitern
- `src/services/map/kataster/autoLayerGenerator.ts` -- neue Funktion, die pro Parzelle `flurbuchReader`-Unterzeilen mit abweichendem Owner in `JsonSubArea[]` mappt und vor dem Schreiben zuweist
- `src/services/map/kataster/mapReader.ts` -- `Parzelle.subareas` Feld; `readParzellen` erhält `registry`-Parameter und befüllt `subareas` per `registry.get(gemeinde,flur,nr)`
- `src/services/map/kataster/mapGenerator.ts` -- `generateMetadata`: `ParzellenRegistry` einmal pro Gemeinde laden (`parzellenReader.readParzellen(gemeinde)`) und an `mapReader.readParzellen` übergeben
- `src/services/map/kataster/metadataJsonWriter.ts` -- `SubAreaExport`-Typ, `ParzelleExport.u`-Feld, Mapping inkl. `isExportReinertrag()`-Filter in `writeMetadataParzellen`

## Tasks & Acceptance

**Execution:**
- [x] `src/services/map/kataster/parzellenReader.ts` -- `JsonSubArea`-Interface (eigentuemer, mutterrolle, typPlain, klasse, flaeche, reinertrag), `SubArea`-Klasse, `JsonParzelle.subareas?`, `Parzelle.subareas:SubArea[]=[]`, `parseJsonSubareas()` analog zu `parseJsonBuilding` (reine Feldübernahme, keine Punkte) und Aufruf in `readParzelle()` -- Basis-Datenmodell für den In-Memory-Read
- [x] `src/services/map/kataster/parzellenRegistry.ts` -- `Parzelle.subareas:JsonSubArea[]=[]` Feld, in `export()` mit ausgeben -- Transportformat für `auto/*.json`
- [x] `src/services/map/kataster/autoLayerGenerator.ts` -- Funktion `enrichSubareas(parzellen)`, die je Parzelle `flurbuchReader.loadEntry(...)` nutzt, `subrows` mit `owner != null && owner != entry.owner` filtert und in `p.subareas` schreibt (Fläche via `subrow.areaTaxable.add(subrow.areaNonTaxable).toString()`, Reinertrag via `subrow.reinertrag?.toString() ?? null`); Aufruf in `generateAutoLayer` nach `enrichAreaTypes` -- verbindet Flurbuch-Rohdaten mit dem Export
- [x] `src/services/map/kataster/mapReader.ts` -- `Parzelle.subareas:SubArea[]=[]` Feld (Import `SubArea` aus `parzellenReader`); `readParzellen(gemeinde, flur, registry)` Signatur erweitern, nach dem Erzeugen von `parzelle` per `registry.get(gemeinde, flur, parzelle.nr)?.subareas` befüllen -- bringt die Daten aus dem In-Memory-Modell in den DB-basierten Export-Pfad
- [x] `src/services/map/kataster/mapGenerator.ts` -- in `generateMetadata()` je Gemeinde einmal `await parzellenReader.readParzellen(gemeinde)` aufrufen und das Ergebnis an jeden `mapReader.readParzellen(gemeinde, flur.getId(), registry)`-Aufruf übergeben -- vermeidet Mehrfachlesen pro Flur
- [x] `src/services/map/kataster/metadataJsonWriter.ts` -- `SubAreaExport`-Typ `{e,a,t,k,f,r}`; `ParzelleExport.u:SubAreaExport[]|null`; in `writeMetadataParzellen` mappen, `r` via `gemeinde.isExportReinertrag() ? sa.reinertrag : null` -- macht die Daten für die UI verfügbar

**Acceptance Criteria:**
- Given eine Parzelle im Flurbuch mit einer Unterzeile mit abweichendem Eigentümer, when `autoLayerGenerator.generateAutoLayer` läuft, then enthält die geschriebene `auto/<gemeinde>/<flur>/<nr>.json` ein `subareas`-Array mit Eigentümer, Mutterrolle, Art, Klasse, Fläche und Reinertrag dieser Unterzeile.
- Given eine solche `auto/*.json`-Datei, when `parzellenReader.readParzellen` sie einliest, then trägt die resultierende `Parzelle.subareas` dieselben Werte.
- Given `mapGenerator.generateMetadata` läuft für eine Gemeinde mit einer solchen Parzelle, when `metadataJsonWriter.writeMetadataParzellen` die UI-JSON schreibt, then enthält der Parzellen-Eintrag ein `u`-Array mit den entsprechenden Werten (Reinertrag `null`, falls `isExportReinertrag()` false ist).
- Given eine Parzelle ohne abweichende Unterzeile, when derselbe Ablauf durchläuft, then ist `subareas`/`u` in allen drei Formaten ein leeres Array, kein Fehler.

## Design Notes

`flurbuchReader.Parzelle.subrows[0]` ist immer eine Kopie der Hauptzeile selbst (gleicher Owner) — diese muss beim Filtern übersprungen werden, sonst würde die Parzelle sich selbst als Unterfläche exportieren. Die Filterbedingung `subrow.owner != null && subrow.owner != entry.owner` deckt das automatisch ab, da `subrows[0].owner === entry.owner`.

## Verification

**Commands:**
- `npm run build` -- erwartet: keine TypeScript-Fehler
- `npm test` -- erwartet: bestehende Tests bleiben grün

**Manual checks (if no CLI):**
- Für eine bekannte Flur mit Haus-Unterzeile: `genmap auto`/`generate-map`/`generate-metadata` laufen lassen und die erzeugte `auto/*.json` sowie `out_metadata/parzellen_*.json` auf das `subareas`/`u`-Array prüfen.

## Suggested Review Order

**Herleitung der Unterfläche aus dem Flurbuch**

- Einstiegspunkt: filtert Flurbuch-Unterzeilen mit abweichendem Eigentümer und mappt sie auf das Export-Format.
  [`autoLayerGenerator.ts:132`](../../src/services/map/kataster/autoLayerGenerator.ts#L132)

- Null-Guard für `areaTaxable`, da `readArea()` bei komplett leeren Flächen-Zellen `null` liefert (Review-Fix).
  [`autoLayerGenerator.ts:145`](../../src/services/map/kataster/autoLayerGenerator.ts#L145)

- Aufruf im Erzeugungsablauf, direkt nach der bestehenden Kulturarten-Anreicherung.
  [`autoLayerGenerator.ts:285`](../../src/services/map/kataster/autoLayerGenerator.ts#L285)

**Transportformat auto/\*.json**

- `Parzelle.subareas` wird im Export mit ausgegeben.
  [`parzellenRegistry.ts:19-24`](../../src/services/map/kataster/parzellenRegistry.ts#L19-L24)

**Einlesen ins In-Memory-Modell**

- `JsonSubArea`/`SubArea`-Typen: optionale JSON-Felder vs. verbindliche Domain-Klasse.
  [`parzellenReader.ts:25`](../../src/services/map/kataster/parzellenReader.ts#L25)

- `parseJsonSubareas` überträgt die Felder 1:1, ohne Geometrie/Punkte.
  [`parzellenReader.ts:370`](../../src/services/map/kataster/parzellenReader.ts#L370)

- Aufruf beim Einlesen jeder Parzelle.
  [`parzellenReader.ts:405`](../../src/services/map/kataster/parzellenReader.ts#L405)

**Brücke ins DB-basierte UI-JSON**

- `ParzellenRegistry` wird einmal pro Gemeinde geladen, um Mehrfachlesen pro Flur zu vermeiden.
  [`mapGenerator.ts:194`](../../src/services/map/kataster/mapGenerator.ts#L194)

- `mapReader.Parzelle.subareas` wird per Registry-Lookup befüllt statt aus der DB gelesen.
  [`mapReader.ts:171`](../../src/services/map/kataster/mapReader.ts#L171)

- Erweiterte Signatur mit optionalem `registry`-Parameter (Rückwärtskompatibilität zum zweiten Aufrufer in `mapGenerator.ts:258`).
  [`mapReader.ts:122`](../../src/services/map/kataster/mapReader.ts#L122)

**UI-Export**

- Mapping auf die kurzen Schlüssel `e/a/t/k/f/r`, Reinertrag über `isExportReinertrag()` gefiltert; immer ein Array, nie `null` (Review-Fix).
  [`metadataJsonWriter.ts:380`](../../src/services/map/kataster/metadataJsonWriter.ts#L380)

- Neuer `SubAreaExport`-Typ und `ParzelleExport.u`-Feld.
  [`metadataJsonWriter.ts:337`](../../src/services/map/kataster/metadataJsonWriter.ts#L337)
