# Wirkungsjournal – Benutzerhandbuch für Windows

## 1. Was die App ist

Das Wirkungsjournal ist eine installierbare Windows-App. Sie läuft in einem eigenen Fenster, funktioniert offline und speichert alle Eingaben auf diesem PC. Es gibt keinen Server und keine Cloud-Synchronisierung.

Zusätzlich legt die App automatisch Sicherungsdateien in einem Ordner ab, den du einmal auswählst. Diese Sicherung ist wichtig: Sie schützt die Daten auch dann, wenn Browserdaten gelöscht werden.

## 2. Installation

1. Öffne die Journal-URL in **Microsoft Edge**.
2. Klicke auf das Installationssymbol in der Adressleiste oder öffne **Menü → Apps → Diese Website als App installieren**.
3. Bestätige den Namen **Wirkungsjournal**.
4. Die App erscheint im Startmenü. Hefte sie dir bei Bedarf an die Taskleiste an.

Starte die App ab jetzt immer über das Startmenü oder die Taskleiste – nicht über die alte HTML-Datei.

## 3. Erste Einrichtung

### 3.0 Startauswahl

Beim ersten Start – oder wenn die Browserdaten gelöscht wurden – zeigt die App zuerst eine Startauswahl:

- **Sicherung wiederherstellen** für einen vorhandenen Sicherungsordner,
- **JSON-Backup importieren** für eine exportierte Datei,
- **Neues Journal starten** für einen leeren Anfang.

Die App schreibt in dieser Situation nicht automatisch einen leeren Stand über vorhandene Sicherungen. Erst nach deiner Auswahl wird ein neuer Stand gespeichert.

### 3.1 Sicherungsordner wählen

Beim ersten Start erscheint oben ein Hinweis **„Noch keine externe Sicherung“**.

1. Öffne **Tab 4 → Module anpassen**.
2. Klicke unter **Datensicherung & Reset** auf **Sicherungsordner wählen**.
3. Wähle einen Ordner, zum Beispiel **Dokumente**. Die App legt darin den Unterordner **Wirkungsjournal-Backups** an.
4. Erlaube den Zugriff. Klicke danach auf **Jetzt sichern**, damit die erste Sicherung angelegt wird. Alternativ wird sie beim nächsten gespeicherten Eintrag automatisch geschrieben.

Empfohlen ist ein Ordner, der regelmäßig gesichert wird – zum Beispiel Dokumente oder ein freigegebenes OneDrive-Verzeichnis. Die Sicherungsdateien enthalten persönliche Notizen. Lege sie nicht in einen öffentlich zugänglichen Ordner.

### 3.2 Vorhandene Daten übernehmen

Wenn du bereits mit der alten HTML-Datei gearbeitet hast:

1. Öffne die **alte Datei** in dem Browser, in dem du sie bisher benutzt hast.
2. Gehe zu **Tab 3 → Auswertung & Export** und klicke **JSON-Backup sichern**.
3. Öffne die neue App.
4. Gehe zu **Tab 4 → Datensicherung & Reset → JSON-Backup importieren**.
5. Wähle die gesicherte JSON-Datei.
6. Prüfe die Anzahl der Zeitblöcke und Projekte in der Vorschau und bestätige den Import.

Die App legt vor dem Import automatisch eine Sicherung des bisherigen Standes an.

## 4. Tägliche Nutzung

- **Speicher-Badge oben rechts:** „✓ Gespeichert · Uhrzeit“ bedeutet, dass die letzte Änderung lokal geschrieben und geprüft wurde. „⚠️ Nicht gespeichert“ bedeutet, dass etwas nicht geklappt hat; dann sofort die Sicherung prüfen.
- **Sicherungsstatus:** Unter **Tab 4 → Datensicherung & Reset** siehst du, wann die letzte externe Sicherung geschrieben wurde.
- **Offline:** Die App funktioniert ohne Internet. Änderungen werden lokal gespeichert.
- **Drucken/PDF:** Unter **Tab 3** erzeugt **Gesprächs-Handout drucken / PDF** über den Windows-Druckdialog ein PDF oder einen Ausdruck.

## 5. Was tun, wenn die App leer erscheint?

**Wichtig: Keine neuen Einträge anlegen, solange der alte Stand nicht geprüft ist.**

1. Prüfe, ob die **Startauswahl** oder der Hinweis **„Speicherstand prüfen“** erscheint.
2. Klicke auf **Sicherung wiederherstellen**.
3. Wähle die neueste Sicherung aus dem Sicherungsordner.
4. Falls der Ordner nicht verbunden ist, klicke auf **Sicherungsordner verbinden** und wähle denselben Ordner erneut.
5. Alternativ kannst du eine JSON-Backup-Datei importieren.

Die App legt vor jeder Wiederherstellung eine Sicherung des aktuellen Standes an.

## 6. Umzug auf einen anderen PC

1. Auf dem alten PC: **Tab 4 → JSON-Backup exportieren**.
2. Die JSON-Datei auf den neuen PC kopieren.
3. Auf dem neuen PC die App installieren.
4. Sicherungsordner einrichten und die JSON-Datei importieren.

Die Browserdaten werden **nicht** automatisch zwischen PCs übertragen.

## 7. Wichtige Regeln

- Immer die **installierte App** starten, nicht die alte HTML-Datei.
- **Kein InPrivate-Fenster** für die Journal-App verwenden.
- Browserdaten nur löschen, wenn eine aktuelle externe Sicherung vorhanden ist.
- Die **URL der App nicht ändern** (kein Repository umbenennen). Ein neuer Ursprung bedeutet für die App: leerer Speicher.
- Den Ordner **Wirkungsjournal-Backups** nicht löschen.
- Bei einem neuen Windows-Benutzerprofil oder einem neuen PC: JSON-Backup importieren.

## 8. Technische Hilfe

Die ausführlichen Hintergründe stehen in `DATENSICHERHEIT.md`. Die Windows-Abnahme steht in `WINDOWS-ABNAHME.md`.
