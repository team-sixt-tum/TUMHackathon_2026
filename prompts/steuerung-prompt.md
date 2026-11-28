# Prompt: Steuerung von SIXT City vereinheitlichen

> Quelle: Whiteboard des Teams (TUM Hackathon, 28.11.2026). Diesen Prompt als Ganzes an den
> Coding-Agenten geben. Code, Kommentare und HUD-Texte bleiben auf Englisch, wie im Rest des Spiels.

---

Du arbeitest im Spiel `sixt-city` (Three.js + Rapier + React + Vite, TypeScript) im Repo
`TUMHackathon_2026`. Setze die unten festgelegte Tastenbelegung **genau so** um. Hol vorher den
neuesten Stand von `main` und lies die betroffenen Dateien, bevor du sie änderst. Im Team
arbeiten mehrere Leute gleichzeitig.

## 1. Zielbelegung (verbindlich)

| Taste | Funktion | Gilt wann |
|---|---|---|
| **W A S D** und **Pfeiltasten ← ↑ → ↓** | Bewegen: zu Fuß laufen, im Auto Gas / Bremse / Lenken | immer (Ausnahme: Radio-Rad offen, siehe 3.4) |
| **E** | **Einsteigen** in ein nahes Auto (bzw. Aussteigen im Auto) | nur **ohne aktiven Anruf** |
| **E** | **Anruf von CARa annehmen** | während CARa klingelt |
| **E** | **Laufenden Anruf auflegen** | während eines laufenden Calls mit CARa |
| **R** | **Radio** (im Auto: Radio-Rad öffnen/schließen, zu Fuß: Radio an/aus) | wenn CARa **nicht** klingelt |
| **R** | **Anruf wegdrücken** (ablehnen) | während CARa klingelt |
| **T** | **CARa selbst anrufen** | nur wenn gerade kein Anruf klingelt oder läuft |
| **K** | **Kleber / Sticker** (Sticker-Rad bzw. Sticker setzen, wie heute) | immer |
| **C** | **Innenansicht** (Kamera Außen ↔ Cockpit) | im Auto |
| **Esc** | **gesperrt**: löst im Spiel nichts aus | immer |

Wichtig: **E** und **R** sind kontextabhängig. Der Anrufzustand hat **Vorrang** vor allem anderen.

## 2. Zustände und Vorrangregeln

Lege eine einzige zentrale Stelle an (z. B. `src/engine/controls.ts` oder im `GameEngine`), die für
jeden Tastendruck anhand des aktuellen Zustands entscheidet, was passiert. Keine zweite
Komponente darf dieselbe Taste parallel auswerten.

Anrufzustand aus `CaraCall.tsx` (Phasen heute: `idle | ringing | connecting | live | ended`):

1. **`ringing`** (CARa ruft an):
   - `E` = annehmen. **Nicht** einsteigen, auch wenn ein Auto in Reichweite ist.
   - `R` = wegdrücken. **Nicht** das Radio-Rad öffnen und das Radio **nicht** umschalten.
   - `T` = nichts tun (es klingelt ja schon).
2. **`connecting` / `live`** (Gespräch läuft oder baut sich auf):
   - `E` = auflegen. **Nicht** einsteigen/aussteigen.
   - `R` = Radio wie gewohnt. Das Radio wird während des Calls ohnehin leiser gedreht.
   - `T` = nichts tun.
3. **`idle` / `ended`** (kein Anruf):
   - `E` = einsteigen / aussteigen wie bisher.
   - `R` = Radio wie bisher.
   - `T` = CARa anrufen (ausgehender Call).

Wichtig: Ein Tastendruck löst **genau eine** Aktion aus. Wird E zum Annehmen verbraucht, darf
derselbe Druck nicht zusätzlich die Einsteige-Logik erreichen (`consumePress` nur einmal, an der
zentralen Stelle).

## 3. Konkrete Änderungen gegenüber dem heutigen Code

1. **Annehmen**: heute `CARA_CALL_KEY = 'KeyT'` (Annehmen und Anrufen auf T). Neu: Annehmen mit
   **E**, Anrufen mit **T**. Ein Druck auf T, während es klingelt, nimmt **nicht** mehr an.
2. **Wegdrücken / Auflegen**: heute `CARA_HANGUP_KEY = 'KeyG'`. Neu: **R** = wegdrücken (beim
   Klingeln), **E** = auflegen (im laufenden Call). **G** ist danach frei und wird nicht mehr benutzt.
3. **Esc sperren**:
   - In jedem `keydown`-Handler für `Escape` `preventDefault()` aufrufen und nichts weiter tun.
   - Alle heutigen Esc-Funktionen entfernen bzw. ersetzen:
     - Buchungs-Overlay schließen (`App.tsx`) → über den Schließen-Button im Overlay und erneut **B**.
     - Radio-Rad schließen (`GameEngine.handleRadioWheelInput`) → mit **R** oder **Enter** (gibt es schon).
     - Sticker-Rad schließen (`GameEngine.handleStickerWheelInput`) → erneut **K**. **Enter**
       klebt weiterhin den gewählten Sticker und schließt das Rad.
   - Bekannte Grenze, nicht lösbar: Der Browser beendet beim Druck auf Esc **immer** den
     Pointer-Lock bzw. Vollbild. Das darf das Spiel nicht kaputt machen. Ein Klick auf die
     Spielfläche holt den Pointer-Lock zurück. Zeige dafür einen kurzen Hinweis an.
4. **Pfeiltasten**: Sie bewegen Figur und Auto schon heute (`isAnyDown(['KeyW','ArrowUp'])` usw.).
   Ausnahme bleibt: Solange das **Radio-Rad** offen ist, wählen ← → einen Song und lenken nicht.
5. **K, C**: Die Funktion bleibt, nur prüfen, dass nichts anderes K oder C mitbenutzt.

## 4. Tasten, die NICHT auf dem Whiteboard stehen (bleiben unverändert)

Diese Belegungen gibt es heute. Sie bleiben, solange sie nicht mit Abschnitt 1 kollidieren:
`B` Buchen, `I` Auto-Infos, `M` Ton an/aus, `N` nächster Song, `Q` Upgrade abwerfen,
`F` SIXT-Reparatur, `Space` Springen bzw. Handbremse, `Shift` Sprinten, `Enter` (Radio-Rad
schließen, Ladebildschirm), `F3` Debug.

Hinweis: Die frühere Beraterin „Clara“ auf `P` ist entfernt („cara clara cleanup“). `P` bleibt
frei. Der einzige Anruf-Mechanismus ist CARa in `src/ui/CaraCall.tsx` (mit `src/ui/caraContext.ts`).

## 5. HUD und Doku

- Die Steuerungs-Liste im HUD (`src/ui/Hud.tsx`) zeigt die neue Belegung, kontextabhängig:
  - Klingelt CARa, steht prominent: **E** „Annehmen“, **R** „Ablehnen“.
  - Im laufenden Call: **E** „Auflegen“.
  - Sonst: **E** „Einsteigen“ bzw. „Aussteigen“, **R** „Radio“, **T** „CARa anrufen“.
- Der Klingel-Bildschirm von CARa (`CaraCall.tsx`) zeigt dieselben Tasten (E / R statt T / G).
- Die Steuerungs-Tabellen in `sixt-city/README.md` entsprechend aktualisieren.

## 6. Abnahme (selbst prüfen, bevor du fertig meldest)

1. Zu Fuß neben einem Auto, CARa klingelt, **E** → Anruf wird angenommen, Figur steigt **nicht** ein.
2. Im Auto, CARa klingelt, **R** → Anruf weggedrückt, Radio-Rad öffnet sich **nicht**, Radio unverändert.
3. Im laufenden Call **E** → Anruf endet, Figur/Auto ändert sich nicht.
4. Kein Anruf, **E** neben Auto → einsteigen. Im Auto **E** → aussteigen.
5. Kein Anruf, **T** → ausgehender Anruf an CARa. Während es klingelt, **T** → passiert nichts.
6. **Esc** in jeder Lage (zu Fuß, im Auto, Buchungs-Overlay offen, Radio-Rad offen) → im Spiel
   passiert nichts. Overlay und Rad bleiben offen und lassen sich über die neuen Wege schließen.
7. **Pfeiltasten** bewegen Figur und Auto wie WASD. Bei offenem Radio-Rad wählen sie Songs.
8. **K** öffnet und schließt das Sticker-Rad, **Enter** klebt. **C** schaltet die Innenansicht.
9. `npx tsc -b` ist fehlerfrei, und keine Taste löst zwei Aktionen gleichzeitig aus.

Halte den Diff klein, ändere nur die Steuerung und ihre Anzeigen. Vor dem Push den neuesten
`main` holen, sauber zusammenführen und erst nach dem Test des Teams pushen.
