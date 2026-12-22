# Activity Assistant (Prototyp)

Schwebender Arc Reactor über allen Fenstern. Er zeigt, was jede laufende Claude-Sitzung gerade tut.

- **Klick:** Panel auf/zu. **Ziehen:** verschieben (Position wird gemerkt). **Rechtsklick oder Tray-Symbol:** Menü, auch zum Beenden.
- **Punkte im Reactor:** eine Farbe je Sitzung. Im Panel hält ein Klick auf eine Sitzung sie fest, ein zweiter gibt sie wieder frei.
- **Braucht dich eine Sitzung** (Erlaubnis, Frage, Fehler), wechselt der Reactor zu ihr, auch wenn eine andere festgehalten ist.
  Er wackelt, pulsiert und zeigt eine Sprechblase, bis du sie anklickst oder die Sache erledigt ist; alle 30 s wackelt er erneut.
  Dazu spielt er einen leisen Klang, alle 2 Minuten wieder, bis du reagierst (im Menü abschaltbar und anhörbar).
  Warten mehrere, kommt die am längsten wartende zuerst. Ein offenes Panel bleibt stehen und zeigt oben einen Hinweis.
- **Sonst** zeigt er die festgehaltene Sitzung, ohne Festhalten zuerst arbeitende, dann fertige.

## Einrichten

Windows, mit [Node.js](https://nodejs.org). Die Mods **activity-panel** und **activity-beacon** aus
[claude-mods](https://github.com/tianvay/claude-mods) installieren, dann in diesem Ordner `npm install` ausführen.

## Starten

`Assistent starten.cmd` doppelklicken, oder `npm start`. `npm run demo` zeigt erfundene Sitzungen.

Beim Anmelden an Windows startet er über eine Verknüpfung im Autostart-Ordner. `autostart.ps1` legt sie an, `autostart.ps1 -Off` entfernt sie.

## Aufbau

1. Der Mod **activity-beacon** liest den Zustand des Activity-Panels (nur lesend) und schreibt je Sitzung
   `~/.claude/activity-assistant/sessions/<id>.json`, bei Änderungen und spätestens alle 5 s.
   Ohne das Activity-Panel hat er nichts zu melden.
2. Diese Electron-App liest die Dateien alle 0,5 s. Dateien, die älter als 20 s sind, gelten als beendet.
   Einstellungen liegen in `~/.claude/activity-assistant/settings.json`. Nichts geht ins Netz.

`view.mjs` macht aus einer Datei die Anzeige, `layout.js` platziert das Fenster, `vendor/` ist die Grafik des Panels
(neu holen mit `npm run sync-art`). Tests: `npm test`. Bilder aller Ansichten: `npx electron . --demo --shot=<Ordner>`.
