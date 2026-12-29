# nah & gut — privater Marktplatz

Ein erster Web-MVP für Produkte und Dienstleistungen mit Preisen, Anfragen ohne Online-Zahlung und persönlicher Freigabe neuer Mitglieder. Die Oberfläche nutzt Supabase Auth und erzwingt Rollen und Freigaben zusätzlich mit Row Level Security in der Datenbank.

## Lokal starten

1. Erstelle ein Supabase-Projekt und führe `supabase/schema.sql` im SQL Editor aus.
2. Registriere dein Konto über die App. Mache dieses Konto anschließend einmalig zum Admin, indem du den kommentierten SQL-Befehl am Ende von `supabase/schema.sql` mit deiner E-Mail im Supabase SQL Editor ausführst.
3. Trage Projekt-URL und den öffentlichen **anon/publishable key** in `config.js` ein. Verwende niemals den `service_role`-Key im Browser.
4. Starte einen lokalen Webserver im Repository, zum Beispiel `python3 -m http.server 8000`, und öffne `http://localhost:8000`.
5. In Supabase Auth muss die lokale und später produktive URL als erlaubte Redirect-/Site-URL eingetragen werden. Für den Produktivbetrieb die App ausschließlich über HTTPS bereitstellen. Die App blockiert HTTP außerhalb von localhost und akzeptiert Supabase-HTTP-Verbindungen ausschließlich zu localhost.

## Zugriff und QR-Code

Der QR-Code führt zur Anmeldeseite, enthält aber keinen geheimen Einladungscode. Die Registrierung akzeptiert ausschließlich einmalig nutzbare Einladungslinks, die ein Admin erzeugt. Jeder Link verfällt nach 7 Tagen oder unmittelbar nach seiner Verwendung. Nur der Hash des Links wird in Supabase gespeichert; das Klartext-Token wird nur an die eingeladene Person weitergegeben. Neue Konten bleiben zusätzlich bis zur persönlichen Admin-Freigabe gesperrt.

Aktiviere in Supabase Auth unbedingt die E-Mail-Bestätigung, verwende eine Mindestlänge von mindestens 12 Zeichen und erhöhe den Rate-Limit-Schutz für Auth-Anfragen. Schütze Admin-Konten mit einem starken, einzigartigen Passwort und Mehrfaktor-Authentifizierung. Die RLS-Regeln schützen Produktdaten und Anfragen auch dann, wenn jemand die Supabase-API direkt aufruft.

QR-Codes werden lokal im Browser erzeugt; URLs und IP-Adressen gehen dafür nicht an einen QR-Dienst. Der allgemeine QR-Code öffnet die Anmeldeseite. Admins können außerdem einen persönlichen QR-/Einladungslink erzeugen; dieser ist einmalig nutzbar und läuft nach 7 Tagen ab. Der zufällige Einladungstoken steht im URL-Fragment (wird nicht an den Webserver übertragen), wird nach dem Laden aus der Browser-Adresszeile entfernt und nur als Hash in Supabase gespeichert. Ein QR-Code selbst ist nicht verschlüsselt und darf keine Sitzungstokens oder privaten Daten enthalten.

Die Content Security Policy blockiert Drittanbieter-Skripte, Fonts und Bilder. Für öffentliches Hosting HTTPS/HSTS und die HTTP-Sicherheitsheader `X-Content-Type-Options: nosniff` und `Content-Security-Policy: frame-ancestors 'none'` beim Hosting-Anbieter aktivieren.

## MVP-Umfang

- Konto erstellen und anmelden
- Admin-Freigabe für neue Mitglieder
- Produkt- und Dienstleistungskatalog mit Preisen
- Anfrage an den Anbieter ohne Online-Zahlung
- Admin kann Mitglieder freischalten, Produkte ergänzen und Anfragen ansehen
- QR-Code führt zum geschützten Anmelde-/Freigabeprozess

Die Supabase-URL und der anon key sind öffentliche Client-Konfiguration. Sicherheit entsteht durch Authentifizierung und die Datenbankrichtlinien; private Supabase-Schlüssel gehören niemals in dieses Frontend. Die App blockiert bekannte `sb_secret_`- und JWT-`service_role`-Schlüssel zusätzlich. Anmeldesitzungen liegen nur im `sessionStorage` und werden beim Schließen des Tabs verworfen. Der QR-Encoder ist lokal unter `vendor/` eingebunden (qrcode-generator 2.0.4, MIT); die genaue Paketversion ist in `package-lock.json` festgelegt.
