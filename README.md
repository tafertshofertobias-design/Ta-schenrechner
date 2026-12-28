# nah & gut — privater Marktplatz

Ein erster Web-MVP für Produkte und Dienstleistungen mit Preisen, Anfragen ohne Online-Zahlung und persönlicher Freigabe neuer Mitglieder. Die Oberfläche nutzt Supabase Auth und erzwingt Rollen und Freigaben zusätzlich mit Row Level Security in der Datenbank.

## Lokal starten

1. Erstelle ein Supabase-Projekt und führe `supabase/schema.sql` im SQL Editor aus.
2. Registriere dein Konto über die App. Mache dieses Konto anschließend einmalig zum Admin, indem du den kommentierten SQL-Befehl am Ende von `supabase/schema.sql` mit deiner E-Mail im Supabase SQL Editor ausführst.
3. Trage Projekt-URL und den öffentlichen **anon/publishable key** in `config.js` ein. Verwende niemals den `service_role`-Key im Browser.
4. Starte einen lokalen Webserver im Repository, zum Beispiel `python3 -m http.server 8000`, und öffne `http://localhost:8000`.
5. In Supabase Auth muss die lokale und später produktive URL als erlaubte Redirect-/Site-URL eingetragen werden. Für den Produktivbetrieb die App ausschließlich über HTTPS bereitstellen.

## Zugriff und QR-Code

Der QR-Code führt zur Anmeldeseite und enthält keine Zugangsdaten. Jede Person mit dem Link kann ein Konto beantragen; neue Konten sind standardmäßig `pending` und sehen den Marktplatz erst nach persönlicher Freigabe durch einen Admin. Aktiviere in Supabase Auth die E-Mail-Bestätigung und schütze Admin-Konten mit einem starken, einzigartigen Passwort. Die RLS-Regeln schützen Produktdaten und Anfragen auch dann, wenn jemand die Supabase-API direkt aufruft. Ein QR-Code selbst ist kein Verschlüsselungsverfahren und sollte keine geheimen Tokens oder personenbezogenen Daten enthalten.

Die aktuelle QR-Vorschau wird über einen QR-Bilddienst erzeugt und übermittelt ausschließlich die öffentliche URL der Anmeldeseite. Für eine vollständig lokale QR-Erzeugung sollte vor einem öffentlichen Rollout eine geprüfte QR-Bibliothek eingebunden werden.

## MVP-Umfang

- Konto erstellen und anmelden
- Admin-Freigabe für neue Mitglieder
- Produkt- und Dienstleistungskatalog mit Preisen
- Anfrage an den Anbieter ohne Online-Zahlung
- Admin kann Mitglieder freischalten, Produkte ergänzen und Anfragen ansehen
- QR-Code führt zum geschützten Anmelde-/Freigabeprozess

Die Supabase-URL und der anon key sind öffentliche Client-Konfiguration. Sicherheit entsteht durch Authentifizierung und die Datenbankrichtlinien; private Supabase-Schlüssel gehören niemals in dieses Frontend.
