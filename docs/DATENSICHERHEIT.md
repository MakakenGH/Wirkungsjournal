# Datensicherheit des Wirkungsjournals

## Wo die Daten liegen

Die App speichert denselben Journalstand an drei Stellen:

1. **Lokaler Hauptspeicher:** `localStorage` im Edge-Profil, Schlüssel `kja_wirkungsjournal_v5`. Jeder Speichervorgang wird zurückgelesen und geprüft.
2. **Interne Wiederherstellung:** IndexedDB-Datenbank `wirkungsjournal-storage` mit aktuellem Stand, Tagesständen und Sicherungen vor Import, Wiederherstellung und Zurücksetzen.
3. **Externe Sicherung:** Ordner `Wirkungsjournal-Backups`, den du einmal auswählst. Dort liegen `Wirkungsjournal-latest.json`, Tagesdateien und Sicherungen vor besonderen Aktionen.

Es gibt keinen Server, keine Cloud-Synchronisierung, keine Analyse und keine externen Netzwerkanfragen.

## Was wann überlebt

| Ereignis | Lokaler Speicher | Interne Sicherung | Externe Sicherung |
|---|---|---|---|
| App schließen / neu öffnen | ✅ | ✅ | ✅ |
| Windows neu starten | ✅ | ✅ | ✅ |
| Offline arbeiten | ✅ | ✅ | ✅ |
| Edge-Cookies/Site-Data löschen | ❌ | ❌ | ✅ |
| InPrivate-Fenster | ❌ | ❌ | ✅ (nur wenn Ordner verbunden) |
| Anderer Browser / anderer PC | ❌ | ❌ | ✅ (JSON importieren) |
| Speicherdruck / Eviction | ⚠️ möglich | ⚠️ möglich | ✅ |
| App deinstallieren | ❌ | ❌ | ✅ |
| Sicherungsordner gelöscht | ✅ (solange Browserdaten bleiben) | ✅ | ❌ |

## Warum externe Sicherungen Pflicht sind

Eine PWA speichert primär im Browserprofil. „Cookies und Website-Daten löschen“, ein Zurücksetzen des Edge-Profils, ein neues Windows-Benutzerkonto oder ein anderer PC führen dazu, dass die App ihren lokalen Stand nicht mehr sieht. Die externe Sicherung ist die einzige Kopie außerhalb dieses Browserprofils.

Deshalb:

- Bei der ersten Einrichtung einen Sicherungsordner wählen.
- Der Hinweis „Noch keine externe Sicherung“ bleibt sichtbar, bis das erledigt ist.
- Nach der Ordnerauswahl **Jetzt sichern** klicken; die App schreibt nicht automatisch einen leeren Stand beim Verbinden.
- Vor Import, Wiederherstellung und Zurücksetzen legt die App zusätzliche Sicherungen an.
- Bei fehlendem lokalem Stand zeigt die App zuerst eine Startauswahl. Ein leeres Journal wird nicht ungefragt über eine vorhandene Sicherung geschrieben.

## Sicherungsdateien

- `Wirkungsjournal-latest.json` – immer der neueste Stand.
- `Wirkungsjournal-YYYY-MM-DD.json` – Tagesstand, wird am selben Tag aktualisiert.
- `Wirkungsjournal-<anlass>-<zeit>.json` – Sicherung vor Import, Wiederherstellung, Zurücksetzen, manueller Sicherung.
- Aufbewahrung: 30 Tagesdateien, 20 Vor-Aktions-Sicherungen, 10 manuelle Sicherungen. Ältere Dateien werden nur gelöscht, wenn sie dem App-Namensschema entsprechen.

Jede Sicherung enthält den Journalstand plus einen `__meta`-Block mit Formatversion, Zeitstempel, Anzahl der Einträge und einer SHA-256-Prüfsumme. Die alte HTML-App ignoriert `__meta` und kann die Datei weiterhin importieren.

## Grenzen

- **Keine Verschlüsselung:** Die JSON-Dateien sind lesbar. Wähle einen geschützten lokalen Ordner; nutze Windows BitLocker; lege sie nicht in einen öffentlichen Cloud-Ordner.
- **Keine Garantie gegen alle Ereignisse:** Wenn Browserdaten gelöscht werden, der Sicherungsordner fehlt und keine JSON-Datei existiert, sind die Daten verloren. Das ist die bewusste Grenze einer PWA.
- **Zurücksetzen entfernt auch Quarantäne-Kopien:** Beim ausdrücklichen „Alle Daten löschen“ werden beschädigte Rohkopien mit entfernt. Der alte Stand liegt dann nur in der zuvor angelegten lokalen/externen Sicherung.
- **Zurücksetzen entfernt den alten v4-Schlüssel:** Damit nach einem Reset keine alten Daten erneut importiert werden. Die vorher angelegte Sicherung bleibt der Weg zurück.
- **URL-Stabilität:** Ein neuer Hostname oder ein umbenanntes Repository ist für den Browser ein neuer Speicherort. Die externe Sicherung kann den Stand wiederherstellen, aber die URL sollte stabil bleiben.
- **Mehrere Fenster:** Die App erkennt Änderungen aus einem anderen Fenster und verweigert das Überschreiben eines neueren Standes. Das ältere Fenster muss neu geladen werden.

## Empfohlene Betriebsregeln

1. Installierte App verwenden, nicht die alte HTML-Datei und kein InPrivate-Fenster.
2. Sicherungsordner unter Dokumente oder einem freigegebenen, gesicherten Ordner wählen.
3. Regelmäßig prüfen, ob unter **Tab 4 → Datensicherung & Reset** eine aktuelle Sicherung steht.
4. Vor einem PC-Wechsel zusätzlich ein JSON-Backup exportieren.
5. Bei leerer App zuerst wiederherstellen, nicht neu eintragen.
