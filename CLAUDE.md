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
| **PWA** | `docs/` | Vanilla JS (ES-Module), sql.js (SQLite/WASM), Service Worker | **einzige genutzte und weiterentwickelte App** |
| Desktop | `main.py`, `app.py`, `gui/` … | Python ≥ 3.10, Tkinter/ttk, sqlite3 | **eingefroren** – wird nicht genutzt und nicht weiterentwickelt |
| iOS | `ios/KegelBrueder/` | SwiftUI, SQLite3 (C-API), iOS 17 | **eingefroren** – wird nicht genutzt und nicht weiterentwickelt |
| Sync-Backend | `sync-worker/` | Cloudflare Worker + KV | nur von der PWA genutzt |

**Verbindliche Entscheidung des Projektinhabers (05.12.2026):** Genutzt wird
ausschließlich die PWA. Desktop- und iOS-App werden aktuell weder genutzt noch
weiterentwickelt. Sie bleiben vorerst als Referenz im Repository, erhalten aber
keine Fehlerbehebungen, keine Feature-Parität und keine Anpassungen an
Schemaänderungen. Neue Arbeit betrifft nur `docs/` und `sync-worker/`.

Historisch lesen/schreiben alle drei Clients dieselbe Datei **`kegelbruder.db`**
mit demselben Schema (§3); einen gemeinsamen Sync gab es nie (§6).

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
Kassenbuch entfernt. Bei den Schulden wird nur die Änderung durch die
Anwesenheit zurückgenommen (`sessionSchuldDelta`: Startgeld bzw. Strafe minus
dort gezahlter Betrag, `_schuldenZuruecknehmen`). Zahlungen, die danach
unabhängig in der Kasse gebucht wurden, bleiben dadurch erhalten. Bis
05.12.2026 wurde stattdessen absolut auf `preSessionSchulden` zurückgesetzt.

**Gewollt (Entscheidung des Projektinhabers, 05.12.2026):** Abbrechen, „Zurück“
und Spielausfall nehmen auch die bei der Anwesenheit tatsächlich kassierten
Zahlungen wieder aus Kassenstand bzw. Kontostand heraus. Das ist kein Bug.

Der Session-Zustand (`sessionTx`, `preSessionSchulden`, `tiebreakExtras`,
`pumpRank`) wird seit dem 05.12.2026 als JSON unter dem Schlüssel `session` in
`aktuelles_spiel_meta` gespeichert (`DB.speichereSession`,
`_sessionSnapshot()` in `state.js`) und beim Laden wiederhergestellt, ebenso
`runde`. Rücknahmen funktionieren dadurch auch nach einem Reload mitten im
Spiel. Wurde eine Anwesenheit bereits belastet, aber nie ein Spiel gestartet
(Reload oder Sheet während der Sortierung geschlossen), macht
`starteNeuesSpiel()` diese Belastung zuerst rückgängig, statt doppelt zu
belasten.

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

§5.2 und §5.3 beschreiben die eingefrorenen Clients nur noch zur Einordnung.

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
  - `CACHE_NAME = "kegelbrueder-v15"`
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

### 5.2 Desktop (Python) — eingefroren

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

### 5.3 iOS (`ios/`) — eingefroren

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

Relevant ist nur der Sync der PWA: ein manueller Snapshot-Sync zwischen
mehreren PWA-Geräten über den Cloudflare Worker. Zusätzlich gibt es den
manuellen Export/Import der `.db`-Datei in den Einstellungen.

Die eingefrorenen Clients hatten keinen echten Sync: Die Desktop-App erwartete
die DB in einem OneDrive-Ordner, die iOS-App in einem iCloud-Drive-Ordner.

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
  zwei Wege an, einen Merge gibt es nicht:
  - „Jetzt laden“: den Serverstand übernehmen.
  - „Server überschreiben…“: Ein Warndialog nennt Gerät und Zeitpunkt des
    Serverstands. Der Button bleibt gesperrt, bis exakt `ÜBERSCHREIBEN`
    eingetippt ist (generisch über `confirmText` in `alertHostRender`,
    `components.js`). Danach lädt `SyncClient.forceUpload` mit der Revision aus
    der 409-Antwort als `baseRevision` hoch. Hat inzwischen jemand anderes
    hochgeladen, kommt erneut 409, statt einen ungesehenen Stand zu
    überschreiben. Der Worker musste dafür nicht geändert werden.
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

### PWA

- 🟠 Kassenbuch als Freitext: Rücknahmen suchen Buchungen über den Text,
  Auswertungen müssen den Text parsen.
- 🟠 Beim Umbenennen eines Spielers werden laufendes Spiel und Historie nicht
  angepasst.
- 🟠 `Math.max(0, …)` bei Salden (`state.js:207`, `805`, `823`) verwirft
  Differenzen stillschweigend, negative Kassenstände sind unmöglich.

- ✅ Behoben 05.12.2026: Session-Zustand nur im Arbeitsspeicher
  (Doppelbelastung bei Spielausfall nach Reload, „Runde 0“), siehe §4.6.
- ✅ Behoben 05.12.2026: `sync.download()` speichert die Revision erst nach
  erfolgreichem Import (`SyncClient.markDownloaded`). „Alle Daten löschen“
  vergisst die Revision (`SyncClient.forgetRevision`), ein anschließender
  Upload bekommt deshalb 409 statt den Remote-Stand zu überschreiben.
- ✅ Behoben 05.12.2026: Auch ein **Datei-Import** vergisst die Revision.
  Ein Upload danach bekommt 409, statt den Remote-Stand zu überschreiben.
  Bewusst überschreiben geht nach einem 409 über „Server überschreiben…“
  (siehe §6).
- ✅ Behoben 05.12.2026 (zweite Runde, alle mit Test in `tests/fixes.test.mjs`):
  - Import, Zurücksetzen und „Remote laden“ sind während eines laufenden Spiels
    bzw. einer belasteten Anwesenheit gesperrt (Export und Upload bleiben möglich).
  - Der Service Worker cacht nur noch eigene GET-Anfragen, nie fremde Origins
    wie den Sync-Worker. `mascot-mono.svg` und `wordmark.svg` sind im Precache.
  - Die Spende in der Abrechnung wird so angezeigt, wie sie gebucht wird: erst
    nach Tilgung der gesamten offenen Schuld. Eine bereits offene Schuld steht
    als „+ X € bereits offen“ unter „Zu zahlen“ (`row.offeneSchuld`).
  - Vollnamen: Die DB ist die einzige Quelle. Der alte localStorage-Schlüssel
    `kegelbruder_vollnamen` wird beim Start einmalig in leere DB-Felder
    übernommen und dann gelöscht.
  - @Erwähnung im Archiv: Auswahl per Enter/Tab funktioniert, Umlaute werden
    erkannt (`\S` statt `\w`).
  - `resetAll` führt `applyMigrations` aus, das Regelbuch ist sofort wieder da.
  - Beschädigte Datenbank: Der Startbildschirm bietet „Beschädigte Datei
    sichern“ und „Lokale Daten verwerfen“ (Bestätigung durch Eintippen von
    `LÖSCHEN`). Die Fehlermeldung wird escaped.
  - In einer Anwesenheit neu angelegte Gäste (`gastFuerSessionAnlegen`,
    `sessionNeueGäste`) werden bei „Zurück“, Abbruch und Spielausfall wieder
    entfernt, sofern sie danach nichts mehr offen haben.
  - Die Theme-Auswahl zeigt die gewählte Option sofort als aktiv.
  - `vm.billingRows`/`billingGezahlt` entfernt (tot). `archivFehler` wird
    nach Abrechnung bzw. Spielausfall als Meldung angezeigt.
  - Veralteter Kommentar in `settings.js` korrigiert.
- 🟠 Offen, braucht eine Regelentscheidung – Stechen:
  - `getTiedPlayers` behandelt nur die erste Gleichstandsgruppe (`state.js`).
  - Ein Sieg „über die wenigsten Pumpen“ wird in `resolveRanking` ignoriert.
  - Pumpen, Neuner und Kranz aus dem Pumpen-Stechen werden verworfen.
  - Die Archiv-Rangliste ignoriert das Stechen.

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
  zwei Wege an, einen Merge gibt es nicht:
  - „Jetzt laden“: den Serverstand übernehmen.
  - „Server überschreiben…“: Ein Warndialog nennt Gerät und Zeitpunkt des
    Serverstands. Der Button bleibt gesperrt, bis exakt `ÜBERSCHREIBEN`
    eingetippt ist (generisch über `confirmText` in `alertHostRender`,
    `components.js`). Danach lädt `SyncClient.forceUpload` mit der Revision aus
    der 409-Antwort als `baseRevision` hoch. Hat inzwischen jemand anderes
    hochgeladen, kommt erneut 409, statt einen ungesehenen Stand zu
    überschreiben. Der Worker musste dafür nicht geändert werden.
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

### PWA

- 🟠 Kassenbuch als Freitext: Rücknahmen suchen Buchungen über den Text,
  Auswertungen müssen den Text parsen.
- 🟠 Beim Umbenennen eines Spielers werden laufendes Spiel und Historie nicht
  angepasst.
- 🟠 `Math.max(0, …)` bei Salden (`state.js:207`, `805`, `823`) verwirft
  Differenzen stillschweigend, negative Kassenstände sind unmöglich.

- ✅ Behoben 05.12.2026: Session-Zustand nur im Arbeitsspeicher
  (Doppelbelastung bei Spielausfall nach Reload, „Runde 0“), siehe §4.6.
- ✅ Behoben 05.12.2026: `sync.download()` speichert die Revision erst nach
  erfolgreichem Import (`SyncClient.markDownloaded`). „Alle Daten löschen“
  vergisst die Revision (`SyncClient.forgetRevision`), ein anschließender
  Upload bekommt deshalb 409 statt den Remote-Stand zu überschreiben.
- ✅ Behoben 05.12.2026: Auch ein **Datei-Import** vergisst die Revision.
  Ein Upload danach bekommt 409, statt den Remote-Stand zu überschreiben.
  Bewusst überschreiben geht nach einem 409 über „Server überschreiben…“
  (siehe §6).
- 🟠 Offen: Sync und Import sind auch während eines laufenden Spiels möglich.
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

### Desktop und iOS (eingefroren, nicht mehr bearbeiten)

Nur relevant, falls einer dieser Clients jemals wieder benutzt werden soll:

- 🔴 Beide laden nur die letzten 200 Kassenbuch-Einträge und schreiben beim
  Speichern nur diese zurück (`cashbox.py:46/67`,
  `SQLiteStore.swift:161/178-181`). **Wer eine aktuelle PWA-Datenbank mit
  einer dieser Apps öffnet und speichert, verliert ältere Kassenbuch-Einträge.**
  Deshalb die `.db` aus der PWA nicht in Desktop/iOS öffnen.
- 🔴 Desktop: wahrscheinliche Doppelabrechnung nach Neustart, doppelte
  Startgeld-Belastung beim Schließen des Reihenfolge-Fensters.
- 🟠 Beide kennen `vollname`, `notiz`, `regeln`, Kontostand/Kartenzahlung und
  Spielausfall nicht; iOS-`SETUP.md` ist veraltet, kein Xcode-Projekt im Repo.
- Die vollständige Fehlerliste beider Clients aus der Analyse vom 05.12.2026
  steht in der Git-Historie dieser Datei (erste Fassung).

---

## 8a. Automatische Prüfung (CI)

GitHub Actions (`.github/workflows/pwa-tests.yml`) läuft bei jedem Pull Request
und bei jedem Push auf `main`. Das Repository ist öffentlich, die Actions-Minuten
sind damit kostenlos.

- `tests/syntax.test.mjs`: `node --check` für alle JS-Dateien in `docs/`
  (ohne `vendor/`) und `sync-worker/worker.js`. Außerdem wird geprüft, dass
  jede Datei aus `PRECACHE_URLS` in `sw.js` existiert.
- `tests/app.test.mjs`: Browser-Regressionstests mit Playwright und Chromium
  gegen einen lokalen statischen Server für `docs/`. Service Worker sind
  blockiert, jeder Test läuft in einem frischen Kontext. Geprüft werden:
  App-Start ohne Fehler, Session nach Reload (keine Doppelbelastung),
  Sync-Revision, Datei-Import, Überschreiben-Dialog.
- Lokal: `cd tests && npm ci && npx playwright install chromium && npm test`.
- Playwright ist auf eine Version gepinnt (`tests/package.json`).

- `tests/fixes.test.mjs`: Regressionstests der zweiten Fehlerrunde (siehe §8).

Neue Fehlerbehebungen bekommen einen Test in `tests/app.test.mjs` bzw.
`tests/fixes.test.mjs`. Für Tests mit mehreren Seitenaufrufen im selben
Speicher gibt es `env.newContext()` und `env.openIn(context, init, selector)`.

## 9. Arbeitsregeln für die Weiterentwicklung

1. **Nur die PWA wird weiterentwickelt** (`docs/`, plus `sync-worker/`).
   Desktop (`*.py`, `gui/`, `*.pyw`) und iOS (`ios/`) nicht anfassen, auch
   nicht „zur Parität“ nachziehen.
2. **Schemaänderungen** als idempotente Migration in `applyMigrations`
   (`db.js`). Bevorzugt additiv (neue Spalten mit Default), damit bestehende
   Datenbanken, Exporte und Sync-Snapshots weiter importierbar bleiben.
   Rücksicht auf Desktop/iOS ist nicht mehr nötig.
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

- Sollen Desktop- und iOS-Code (inkl. `*.pyw`-Altlasten) irgendwann ganz aus
  dem Repository entfernt werden (bleiben in der Git-Historie erhalten)?
  Bis zu einer Entscheidung bleiben sie unverändert liegen.
- Sollen §2-Regeln (passive Anwesenheit, <50-%-Aufschlag) automatisch
  berechnet werden?
- Soll das Kassenbuch strukturiert werden (Betrag/Konto/Typ als eigene
  Spalten) statt Freitext?
- Soll der Sync automatisch statt manuell laufen? Ist ein Upload mit Vorrang
  bei 409 gewünscht?
