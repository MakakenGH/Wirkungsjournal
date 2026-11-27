# Windows-Abnahme – Wirkungsjournal PWA

Diese Prüfung muss auf dem Ziel-PC des Kollegen durchgeführt werden, bevor die App produktiv genutzt wird.

## Vorbereitung

- [ ] Die alte HTML-Datei zeigt im bisherigen Browserprofil noch die erwarteten Daten.
- [ ] Über **Tab 3 → JSON-Backup sichern** wurde ein Backup exportiert.
- [ ] Zusätzlich liegt eine Kopie des Backups auf einem zweiten Datenträger oder einem freigegebenen Ordner.
- [ ] Anzahl der Zeitblöcke, Projekte, Archive und Gesamtstunden sind notiert.
- [ ] Die App-URL ist stabil und über HTTPS erreichbar.

## Installation

- [ ] URL in Microsoft Edge öffnen.
- [ ] Über **Apps → Diese Website als App installieren** installieren.
- [ ] App erscheint im Startmenü.
- [ ] App lässt sich an die Taskleiste anheften.
- [ ] App startet im eigenen Fenster (kein Browser-Rahmen).
- [ ] Manifest und Icons werden im Edge-Entwicklermodus **Application** korrekt angezeigt.
- [ ] Service Worker ist aktiv.

## Erste Einrichtung

- [ ] Sicherungsordner unter **Tab 4 → Datensicherung & Reset** wählen.
- [ ] Ordner `Wirkungsjournal-Backups` wird angelegt.
- [ ] Nach der Ordnerauswahl **Jetzt sichern** klicken (die App schreibt nicht automatisch einen leeren Stand).
- [ ] `Wirkungsjournal-latest.json` wird geschrieben.
- [ ] Die Datei enthält den aktuellen Stand und einen `__meta`-Block.
- [ ] Status zeigt „Aktiv“ und eine letzte Sicherungszeit.
- [ ] Altes JSON-Backup importieren.
- [ ] Vorschau zeigt die erwarteten Anzahlen.
- [ ] Nach dem Import stimmen Zeitblöcke, Projekte, Archive und Gesamtstunden mit den Notizen überein.

## Alltag und Neustart

- [ ] Einen neuen Zeitblock anlegen.
- [ ] Badge zeigt „✓ Gespeichert“ mit Uhrzeit.
- [ ] App schließen und über Startmenü neu öffnen: Eintrag ist vorhanden.
- [ ] Windows neu starten, App öffnen: Eintrag ist vorhanden.
- [ ] Netzwerk deaktivieren, App neu starten: App und Daten laden offline.
- [ ] Einen Eintrag bearbeiten und löschen; beides funktioniert.
- [ ] CSV-Export herunterladen.
- [ ] JSON-Backup exportieren und Inhalt prüfen.
- [ ] Gesprächs-Handout drucken bzw. als PDF speichern.

## Sicherungs- und Fehlerfälle

- [ ] **Edge-Cookies/Website-Daten löschen** (nur nach bestätigter Sicherung!).
- [ ] App neu öffnen: Startauswahl erscheint, keine stillen leeren Daten.
- [ ] **Sicherung wiederherstellen** wählen, Sicherungsordner erneut verbinden.
- [ ] Neueste Sicherung wiederherstellen.
- [ ] Eintrag ist wieder vorhanden.
- [ ] Lokalen Speicher absichtlich beschädigen (z. B. über DevTools).
- [ ] App neu öffnen: beschädigter Stand wird quarantänisiert, Wiederherstellung wird angeboten.
- [ ] Import einer ungültigen JSON-Datei: Fehlermeldung, bestehender Stand bleibt unverändert.
- [ ] Import einer gültigen JSON-Datei: Vorschau, Bestätigung, Pre-Import-Sicherung.
- [ ] „Alle Daten löschen“: falsche Eingabe blockiert; `LÖSCHEN` löscht; Pre-Reset-Sicherung existiert im Sicherungsordner.
- [ ] Zwei App-Fenster öffnen, in einem speichern: das andere zeigt den Hinweis „nicht mehr aktuell“.
- [ ] Im veralteten Fenster speichern: Speichern wird verweigert; nach „Neu laden“ ist der neue Stand da.

## Update

- [ ] Eine neue Version deployen.
- [ ] App öffnen: Update-Hinweis erscheint.
- [ ] „Jetzt aktualisieren“ wählen.
- [ ] App lädt neu, Daten bleiben vollständig.

## Abschluss

- [ ] Sicherungsordner liegt in einem regelmäßig gesicherten Verzeichnis.
- [ ] Kollege kennt den Unterschied zwischen installierter App und alter HTML-Datei.
- [ ] Kollege weiß, was bei einer leeren App zu tun ist.
- [ ] Benutzerhandbuch und Datensicherheitsdokument sind übergeben.
- [ ] Die alte HTML-Datei bleibt als Notfall-Importmöglichkeit erhalten.

**Geprüft von:** ____________________  
**Datum:** ____________________  
**PC / Windows-Version:** ____________________  
**App-URL:** ____________________
