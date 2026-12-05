# CLAUDE.md — KegelBrüder

Projektstand und verbindliche Arbeitsgrundlage für das Repository
`Lightblue87/Kegelbruder`. Erstellt am 05.12.2026 durch eine vollständige
Code-Analyse von `main` (Stand Commit `0f25d94`, PR #19 vom 29.08.2026).

Diese Datei beschreibt den **tatsächlich vorhandenen Code**. Aussagen über
Deployment/Hosting sind aus dem Code abgeleitet und als „nicht belegt“
markiert, wo sie nicht aus dem Repository selbst hervorgehen.

---

## 1. Was ist KegelBrüder?

Eine Verwaltungs-App für einen privaten Kegelclub („Kegel Brüder“):

- Mitglieder (Stammspieler) und Gäste verwalten
- Anwesenheit eines Spieltags erfassen, Startgeld bzw. Abwesenheitsstrafe belasten
- Spielabend erfassen: 4 Runden Punkte, Pumpen, Neuner, Kränze
- Stechen bei Punkt- und Pumpengleichstand
- Abrechnung pro Spieler (Strafen, Zahlung bar/Karte, Spende, Bahngebühr)
- Vereinskasse (Bar + Konto), offene Beträge, Kassenbuch
- Archiv vergangener Spieltage
- Regelbuch des Clubs (nur PWA)

## 2. Die drei Clients (gleiches Datenbankschema)

| Client | Ort | Technik | Status |
|---|---|---|---|
| **PWA** | `docs/` | Vanilla JS (ES-Module), sql.js (SQLite/WASM), Service Worker | **aktiv gepflegt**, funktional am weitesten |
| Desktop | `main.py`, `app.py`, `gui/` … | Python ≥ 3.10, Tkinter/ttk, sqlite3 | älter, seit der PWA kaum weiterentwickelt |
| iOS | `ios/KegelBrueder/` | SwiftUI, SQLite3 (C-API), iOS 17 | nur Quelldateien, kein Xcode-Projekt im Repo |
| Sync-Backend | `sync-worker/` | Cloudflare Worker + KV | nur von der PWA genutzt |

Alle drei Clients lesen/schreiben dieselbe Datei **`kegelbruder.db`** mit
demselben Schema (§3). Sie sind aber **nicht** über einen gemeinsamen Sync
verbunden (§6).

Altlasten im Root: `Kegeln_1.1.2.pyw` und `Kegeln_1.1.2_FIXED.pyw` sind die
ursprüngliche monolithische Tkinter-App auf JSON-Dateibasis. Sie werden von
keinem aktuellen Code referenziert. Die „FIX #1–9“ der FIXED-Version sind in
den modularen Python-Code übernommen. `storage.py` ist leer.

### Historie (aus den PRs)

- 03/2026: Python-App modularisiert (PR #2), GUI-Modernisierung (#1) und
  Stabilisierung (#3) **nicht** gemerged
- 06/2026: Umstieg auf SQLite + iOS-App (#4), Billing-Fixes (#5, #7),
  Spielablauf/Stechen (#6), **PWA eingeführt** (#8, #9), Snapshot-Sync (#10),
  Schuld-bei-Typwechsel (#11), Logos/Regelbuch/Vollnamen (#12, #13), Fixes (#14, #15)
- 07/2026: Regelbuch editierbar (#17)
- 08/2026: Spielausfall-Abrechnung, Sync-Metadaten, Archiv-Suche/-Löschen,
  Offline-Check, 409-Button (#18, #19)

Alle Remote-Branches sind entweder in `main` enthalten oder durch spätere PRs
überholt (Stand 05.12.2026). Es gibt keine offene, ungemergte Arbeit.

---

## 3. Datenmodell (`kegelbruder.db`)

Gemeinsamer Kern (Python `database.py`, PWA `docs/js/db.js`, iOS
`Data/SQLiteStore.swift`):

```text
mitglieder              (name PK, vollname*, typ 'Stamm'|'Gast', offene_zahlung REAL)
kasse_einstellungen     (schluessel PK, wert REAL)
transaktionen           (id, text)                    -- Kassenbuch als Freitext
aktuelles_spiel_spieler (name PK, typ, punkte_r1..r4, pumpen, neuner, kranz,
                         position, offene_zahlung)
aktuelles_spiel_meta    (schluessel PK, wert)         -- runde, abgerechnet, spieler_reihenfolge(JSON)
historie                (id, datum TEXT, spieler_reihenfolge JSON, notiz*)
historie_spieler        (spiel_id FK ON DELETE CASCADE, name, typ, punkte_r1..r4,
                         pumpen, neuner, kranz, offene_zahlung)
historie_transaktionen  (spiel_id FK, text)
app_lock                (id=1, geraet, seit, plattform)   -- Python/iOS
regeln*                 (paragraph, absatz, paragraf_titel, absatz_titel,
                         regel_text, betrag_strafe TEXT)
```

`*` = nur von der PWA angelegt (per Migration). Python und iOS kennen
`vollname`, `notiz` und `regeln` nicht, lassen sie aber unangetastet.

`kasse_einstellungen` enthält Gebühren **und** Salden:

```text
Startgeld 5 · Pumpe 0,50 · Neuner 1 · Kranz 2 · Strafe Stamm 7,50 · Bahngebühr 30
Kassenstand · Kontostand (PWA/iOS) · Letzte_Startgebuehren · regeln_seeded (PWA)
```

Wichtige Eigenschaften:

- Das Kassenbuch (`transaktionen.text`) ist **unstrukturierter Text**, z. B.
  `"dd.mm.yyyy | +x.xx€: …"`. Beträge stehen nicht als Zahl in der DB; Salden
  werden separat in `kasse_einstellungen` geführt. Filter nach Monat/Jahr
  parsen das Datum aus dem Text.
- Gespeichert wird überwiegend nach dem Muster „DELETE ALL + INSERT“
  (Mitglieder, aktuelles Spiel, Transaktionen).
- Keine Schema-Versionsnummer. Migrationen gibt es nur in der PWA
  (`applyMigrations`, `db.js:191`): Spalten `notiz` und `vollname` ergänzen,
  Regeln einmalig anlegen, Altdaten aus localStorage (`kegelbruder_v1`)
  übernehmen.

---

## 4. Fachlogik (Referenz: PWA `docs/js/state.js`)

### 4.1 Anwesenheit (`berechneStartgebuehren`, `state.js:155`)

- Jeder Anwesende (Stamm **und** Gast): `offene_zahlung += Startgeld`.
- Jedes abwesende Stammmitglied: `offene_zahlung += Strafe Stamm` (7,50 = 5 + 2,50).
- Eine Zahlung tilgt zuerst die Schuld. Bar erhöht den Kassenstand, Karte den
  Kontostand. Ein Überschuss wird als Spende gebucht.
- **Nicht umgesetzt** sind zwei Regeln aus dem Regelbuch: die passive
  Anwesenheit vor Runde 2 und der Aufschlag von 5 € für Abwesende, wenn
  weniger als 50 % anwesend sind. Die 50-%-Quote wird nur farblich angezeigt.

### 4.2 Spielrunde

- 4 Runden mit Punkten, dazu Zähler für Pumpen, Neuner und Kranz.
- Eingabe über ein eigenes Numpad (`numpad.js`) statt der Systemtastatur.

### 4.3 Rangfolge und Stechen

- Rang nach Punktsumme.
- Pumpen-Stechen (`pumpenTiebreak.js`): Haben mehrere Spieler die meisten
  Pumpen (> 0), werden Stechrunden gespielt. Das Ergebnis dient nur als
  Sortierhilfe bei Punktgleichstand.
- Punkt-Stechen (`tiebreak.js`): Die meisten Stechpunkte gewinnen, bei
  Gleichstand die wenigsten Pumpen, sonst folgt eine weitere Runde.
- **Die Platzierung hat keine Auswirkung auf Geld.**

### 4.4 Abrechnung (`berechneBillingRows` `state.js:309`, `abrechnungSpeichern` `state.js:381`)

```text
zu zahlen = eigene Pumpen × Pumpe
          + Neuner aller ANDEREN × Neuner
          + Kränze aller ANDEREN × Kranz
```

- Die Strafe wird auf `offene_zahlung` gebucht. Die Buchungen „Startgelder für N Spieler“ und
  „Strafe belastet“ sind reine Info-Einträge ohne Wirkung auf die Salden.
- „Gezahlt“ tilgt zuerst die **gesamte** Schuld inklusive Altschulden, der Rest gilt als Spende.
- Die Bahngebühr wird als Auszahlung vom Kassenstand gebucht.
- Danach wird archiviert und das aktuelle Spiel zurückgesetzt.

### 4.5 Spielausfall (`state.js:517`, nur PWA)

Abend ohne Punkte. Session-Buchungen werden zurückgenommen; dann je
Stammmitglied wählbar: nur Startgeld / Startgeld + Strafe / nichts.
Bahngebühr optional. Wird archiviert.

### 4.6 Abbrechen / Zurück

Session-Buchungen werden anhand ihres Textes (`lastIndexOf`) aus dem
Kassenbuch entfernt und Schulden auf `preSessionSchulden` zurückgesetzt.
Dieser Zustand lebt nur im Arbeitsspeicher (siehe Bugs §8).

### 4.7 Kasse

- Bar- und Kontostand, offene Beträge (nur Stammspieler)
- Ein- und Auszahlung, wahlweise mit Spieler (reduziert dessen Schuld) und Spende
- Umbuchung zwischen Bar und Konto
- Kassenbuch-Anzeige: die letzten 200 Einträge, Filter nach Monat/Jahr

### 4.8 Regelbuch (`rulebook.js`, Standardregeln in `db.js:103-122`)

Reiner Text, editierbar (Regeln und Paragraphen hinzufügen/löschen), **nicht**
mit der Gebührenlogik verknüpft. Inhalt:

- §1 Stammtisch-Beschlüsse per Mehrheit
- §2 Gebühren: Startgeld 5 €, Abwesenheit 2,50 €, unter 50 % Anwesenheit +5 €, Bahn 30 € aus der Kasse
- §4 Kegelregeln (jeweils „eine Runde“ Strafe)
- §5 Stechen
- **§3 fehlt**

---

## 5. Die Clients im Detail

### 5.1 PWA (`docs/`)

- Kein Build-Schritt. HTML wird als String gerendert und per `innerHTML` eingesetzt.
- Hosting: vermutlich GitHub Pages aus `/docs`, denn Pages ist für das
  Repository aktiv und alle Pfade sind relativ. Die Pages-Konfiguration selbst
  ist hier nicht einsehbar.
- `docs/vendor/sql-js`: sql.js ist lokal mitgeliefert (WASM), kein CDN.
- Persistenz:
  - Die ganze DB wird per `sq.export()` als Blob in IndexedDB gespeichert
    (`kegelbrueder-sqlite/files/kegelbruder.db`), entprellt um 80 ms.
  - localStorage enthält das Theme, die Sync-Einstellungen (inklusive Schlüssel
    im Klartext) und `kegelbruder_vollnamen`.
- Service Worker (`sw.js`):
  - `CACHE_NAME = "kegelbrueder-v10"`
  - Cache-first mit Aktualisierung im Hintergrund
  - Ein Update wird erst über das Banner „Jetzt aktualisieren“ aktiv
    (`SKIP_WAITING`), damit ein laufendes Spiel nicht unterbrochen wird.
  - Prüft bei `visibilitychange` und alle 30 Minuten auf Updates.
  - **Bei jeder Änderung an Assets `CACHE_NAME` erhöhen.**
- Views (`docs/js/views/`):
  - `sidebar`, `playerManagement`, `attendance`, `playerSort`, `gameSession`
  - `pumpenTiebreak`, `tiebreak`, `tiebreakShared`, `billing`
  - `cashManagement`, `archive` (Suche, Notiz mit @Erwähnung, Löschen), `rulebook`
  - `settings` (Gebühren, Theme, Import/Export der `.db`, Zurücksetzen, Sync)
- Manifest: `standalone`, Theme `#4285f4`, Sprache Deutsch.

### 5.2 Desktop (Python)

- Start: `python main.py`, nur Standardbibliothek.
- Datenordner aus `app_settings.json`, gedacht für einen OneDrive-Ordner.
- Log: `kegel_brueder.log`.
- Hat **nicht**:
  - Kontostand oder Kartenzahlung
  - Vollnamen, Regelbuch
  - Spielausfall
  - Archiv-Suche, Notiz, Löschen
  - Import/Export
- App-Lock: ein Datensatz in `app_lock`, verfällt täglich um 01:00.

### 5.3 iOS (`ios/`)

- Kein `.xcodeproj` im Repo. Das Projekt wird laut `ios/SETUP.md` manuell in
  Xcode angelegt (Bundle-ID `de.kegelbrueder.app`, iOS 17).
  **`SETUP.md` ist veraltet**: Es beschreibt noch den JSON/OneDrive-Weg.
- Architektur: ein großes `AppViewModel` (≈ 800 Zeilen), `DataStore` und
  `SyncManager` als Singletons, ein eigenes Design-System (`DesignSystem.swift`).
- Die DB liegt in einem per Ordnerauswahl gewählten Verzeichnis (gedacht für
  iCloud Drive), sonst in Documents.
- `SyncManager` ist ein Stub, `OneDriveSyncService.swift` ist toter Code.
- Fehlt gegenüber der PWA:
  - Worker-Sync, Import/Export
  - Regelbuch, Vollnamen
  - Archiv-Suche, Notiz, Löschen
  - Spielausfall
  - Kartenzahlung und Spendenaufteilung bei der Anwesenheit
- Nicht kompilierbar geprüft, weil das Xcode-Projekt fehlt.

---

## 6. Synchronisierung

Es gibt **keinen** gemeinsamen Sync aller Clients:

| Client | „Sync“ |
|---|---|
| PWA | manueller Snapshot-Sync über den Cloudflare Worker |
| Desktop | DB-Datei liegt in einem OneDrive-Ordner |
| iOS | DB-Datei liegt in einem iCloud-Drive-Ordner, Neuöffnen beim Vordergrund |

Ein Austausch zwischen den Clients ist nur manuell über den Export/Import der
`.db`-Datei in der PWA möglich.

### Sync-Worker (`sync-worker/worker.js`)

- Cloudflare Worker mit KV-Binding `KBG_SYNC` und Secret `SYNC_SECRET`.
  Deploy per `wrangler deploy` (siehe `sync-worker/README.md` und
  `wrangler.toml.example`).
- Endpunkte:
  - `GET /sync/:clubId` liefert Metadaten (Revision, Gerät, Zeitpunkt).
  - `GET /sync/:clubId?includeDb=1` liefert zusätzlich `dbBase64`.
  - `PUT /sync/:clubId` mit `{baseRevision, deviceId, deviceName, dbBase64}`.
- Auth: gemeinsamer Bearer-Token. CORS `*`.
- Konflikt: `baseRevision` ≠ Remote-Revision → **409**. Die PWA bietet dann
  „Jetzt laden“ an. Es gibt weder Merge noch Force-Upload.
- PWA-Einstellungen: Endpunkt, Club-ID (Standard `kegelbrueder`), Schlüssel,
  Gerätename. Der Sync wird nur manuell ausgelöst.
- Ob und unter welcher URL der Worker produktiv läuft, geht aus dem Repository
  nicht hervor.

---

## 7. Kosten / Betrieb

Alles läuft kostenlos: GitHub Pages, Cloudflare Workers und KV im Free Tier,
keine kostenpflichtigen APIs. Das soll so bleiben.

---

## 8. Bekannte Bugs und Risiken (Analyse 05.12.2026)

Priorität: 🔴 Datenverlust / falsches Geld · 🟠 falsches Verhalten · 🟡 Kosmetik/Altlast

### Clientübergreifend

- 🔴 **SQLite-Datei in OneDrive/iCloud im WAL-Modus** (Desktop, iOS): Die
  Dateien `-wal` und `-shm` werden getrennt synchronisiert. Es drohen
  Konflikte oder eine beschädigte Datenbank. Der `app_lock` in einer
  synchronisierten Datei schützt nicht zuverlässig.
- 🟠 Kassenbuch als Freitext: Rücknahmen suchen Buchungen über den Text,
  Auswertungen müssen den Text parsen.
- 🟠 Beim Umbenennen eines Spielers werden laufendes Spiel und Historie nicht
  angepasst (alle Clients).
- 🟠 `Math.max(0, …)` bzw. `max(0, …)` bei Salden verwirft Differenzen
  stillschweigend, negative Kassenstände sind unmöglich (PWA, iOS).

### PWA

- 🔴 Der Session-Zustand (`sessionTx`, `preSessionSchulden`, `tiebreakExtras`,
  `pumpRank`) liegt nur im Arbeitsspeicher (`state.js:86-87`). Nach einem
  Reload mitten im Spiel nimmt „Abbrechen“ nichts mehr zurück, und ein
  Spielausfall belastet das Startgeld **doppelt**. `runde` wird nicht geladen
  (`state.js:116-122`).
- 🔴 Abbrechen und Spielausfall nehmen auch tatsächlich kassiertes Bargeld
  zurück; es verschwindet dann aus den Büchern (`state.js:475-484`, `523-532`).
- 🔴 `sync.download()` speichert `lastRevision` **vor** dem Import
  (`sync.js:129`). Schlägt der Import fehl, kann der nächste Upload den
  Remote-Stand überschreiben. Datei-Import und Zurücksetzen setzen
  `lastRevision` nicht zurück. Sync und Import sind auch während eines
  laufenden Spiels möglich.
- 🟠 Der Service Worker cacht jeden GET-Request, auch fremde Origins
  (`sw.js:63-79`). Damit landen auch Sync-Antworten samt DB im Cache, und
  „Status prüfen“ kann eine veraltete Revision anzeigen.
- 🟠 Stechen:
  - `getTiedPlayers` behandelt nur die erste Gleichstandsgruppe (`state.js:722`).
  - Ein Sieg „über die wenigsten Pumpen“ wird in `resolveRanking`
    ignoriert (`state.js:355`).
  - Pumpen, Neuner und Kranz aus dem Pumpen-Stechen werden verworfen.
  - Die Archiv-Rangliste ignoriert das Stechen.
- 🟠 Die angezeigte Spende (`gezahlt − zuZahlen`, `billing.js:64`) weicht von
  der Buchung ab, weil zuerst Altschulden getilgt werden (`state.js:404`).
- 🟠 Vollnamen aus localStorage haben Vorrang vor der DB (`db.js:397`). Nach
  einem Sync-Download überschreiben sie dadurch synchronisierte Werte.
- 🟠 Die @Erwähnung im Archiv lässt sich nicht per Enter/Tab auswählen
  (`archive.js:305` vs. `345`), und `\w` erkennt keine Umlaute.
- 🟠 `resetAll` führt `applyMigrations` nicht aus (`db.js:649`), die Regeln
  fehlen dann bis zum Neustart.
- 🟠 Ist der IndexedDB-Blob defekt, scheitert der Start ohne
  Wiederherstellungsweg (`main.js:371`).
- 🟠 Neue Gäste bleiben auch nach „Zurück“ angelegt.
- 🟡 Die Theme-Auswahl aktualisiert sich nicht (`settings.js:31`).
- 🟡 `vm.billingRows`, `billingGezahlt` und `archivFehler` sind tot.
- 🟡 `mascot-mono.svg` und `wordmark.svg` fehlen in der Precache-Liste.
- 🟡 Der Kommentar in `settings.js:2-4` erwähnt noch einen JSON-Export.

### Sync-Worker

- 🟠 `PUT` liest und schreibt nicht atomar, und KV ist nur eventuell
  konsistent (`worker.js:88-113`). Gleichzeitige Uploads können sich ohne 409
  überschreiben.
- 🟠 Ein Schlüssel gilt für alle Club-IDs, der Vergleich läuft nicht in
  konstanter Zeit (`worker.js:43`), es gibt kein Größenlimit (KV maximal
  25 MiB) und kein Rate-Limit.

### Desktop (Python)

- 🔴 `lade_kasse` lädt nur die letzten 200 Transaktionen (`cashbox.py:46`),
  `speichere_kasse` löscht danach alle und schreibt nur diese zurück
  (`cashbox.py:67`). **Ältere Kassenbuch-Einträge gehen dauerhaft verloren**,
  auch die von anderen Clients.
- 🔴 Wahrscheinliche Doppelabrechnung nach Neustart: Das abgerechnete Spiel
  bleibt im Snapshot (`app.py:303`, `game_session.py:294`), und `abgerechnet`
  wird nie auf `True` gesetzt.
- 🔴 Wird das Reihenfolge-Fenster per X geschlossen, sind Startgeld und
  Strafen schon gebucht, ein neuer Start belastet erneut
  (`attendance.py:198-224`).
- 🟠 Rollback nach Neustart wirkungslos (Session-Zustand im RAM).
- 🟠 Schließen und Neuöffnen der Abrechnung addiert die Stechen-Extras doppelt
  (`billing.py:55`). Ein geschlossener Stechen-Dialog führt in eine
  Endlosschleife (`billing.py:361-387`).
- 🟠 Das Archiv zeigt die Spielreihenfolge als „Platz“ (`billing.py:249-253`).
  Bei zwei Spielen am selben Tag erscheint immer das erste (`archive.py:77`).
- 🟠 Reicht der Kassenstand nicht, schlägt die Bahngebühr ohne Hinweis fehl
  (`cashbox.py:121`).
- 🟠 Umbenennen auf einen vorhandenen Namen überschreibt den anderen Spieler
  (`player_management.py:144`).
- 🟠 Gast-Schulden sind in der Kasse unsichtbar, und das Bearbeiten eines
  Gasts setzt seinen Betrag auf 0.
- 🟠 Nach einem Ordnerwechsel bleibt das alte `Kasse`-Objekt im Speicher und
  überschreibt beim nächsten Speichern die neue DB.
- 🟡 Doppelte Kostenberechnung (`billing.py:113-143` und `160-180`), tote
  Funktionen und Überbleibsel aus der JSON-Zeit in `config.py`.

### iOS

- 🔴 Derselbe 200-Transaktionen-Datenverlust wie in der Desktop-App
  (`SQLiteStore.swift:161`, `:178-181`).
- 🟠 Die Historie wird absteigend geladen (`SQLiteStore.swift:263`), daher:
  - `letzterSpieltag` liefert das **älteste** Spiel (`AppViewModel.swift:802`).
  - Das Archiv zeigt das älteste Spiel oben.
- 🟠 Die Sperre wird im Hintergrund gelöscht und beim Zurückkehren nicht neu
  gesetzt (`KegelBruederApp.swift:52-58`).
- 🟠 Bei der Anwesenheit wird kein Überschuss als Spende abgetrennt.
  Abbrechen bucht immer gegen den Kassenstand, auch bei Kartenzahlung
  (`AppViewModel.swift:151-179`, `493-498`).
- 🟡 `runde` wird nie hochgezählt.
- 🟡 Der Gewinner wird auch bei 0 Punkten hervorgehoben.
- 🟡 Speicherfehler verschwinden stumm in `try?` und `print()`.

---

## 9. Arbeitsregeln für die Weiterentwicklung

1. **Die PWA ist der Referenz-Client.** Neue Fachlogik zuerst dort umsetzen
   (`docs/js/state.js`, `docs/js/db.js`).
2. **Schemaänderungen nur additiv**, weil Desktop und iOS dieselbe Datei lesen:
   - neue Spalten mit Default, keine Umbenennungen
   - in der PWA als idempotente Migration in `applyMigrations`
3. Historische Daten (`historie*`, `transaktionen`) nie unbeabsichtigt
   überschreiben oder kürzen. Insbesondere kein „DELETE ALL + INSERT“ auf
   einer gekürzten Liste.
4. Geldbeträge sauber runden (2 Nachkommastellen) und Salden nie
   stillschweigend kappen.
5. Nach jeder Änderung an PWA-Assets `CACHE_NAME` in `docs/sw.js` erhöhen.
6. Keine kostenpflichtigen Dienste einführen (§7).
7. Keine Secrets ins Repository. Der Sync-Schlüssel gehört nur in
   `wrangler secret` bzw. in die lokalen PWA-Einstellungen.
8. Entwicklung auf `claude/…`-Branches, Merge per PR.
9. Diese Datei bei neuen dauerhaften Erkenntnissen oder erledigten Bugs
   aktualisieren (§8 abhaken bzw. entfernen).

## 10. Offene Grundsatzfragen

- Sollen Desktop und iOS weiter gepflegt oder zugunsten der PWA eingefroren
  werden? Beide fallen funktional deutlich zurück und haben Bugs mit
  Datenverlust.
- Sollen §2-Regeln (passive Anwesenheit, <50-%-Aufschlag) automatisch
  berechnet werden?
- Soll das Kassenbuch strukturiert werden (Betrag/Konto/Typ als eigene
  Spalten) statt Freitext?
- Soll der Sync automatisch statt manuell laufen? Ist ein Upload mit Vorrang
  bei 409 gewünscht?
