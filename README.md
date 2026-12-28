# nah & gut — privater Marktplatz

Ein erster Web-MVP für Produkte und Dienstleistungen mit Preisen, Anfragen ohne Online-Zahlung und persönlicher Freigabe neuer Mitglieder. Die Oberfläche nutzt Supabase Auth und erzwingt Rollen und Freigaben zusätzlich mit Row Level Security in der Datenbank.

## Lokal starten

1. Erstelle ein Supabase-Projekt und führe `supabase/schema.sql` im SQL Editor aus.
2. Registriere dein Konto über die App. Mache dieses Konto anschließend einmalig zum Admin, indem du den kommentierten SQL-Befehl am Ende von `supabase/schema.sql` mit deiner E-Mail im Supabase SQL Editor ausführst.
3. Trage Projekt-URL und den öffentlichen **anon/publishable key** in `config.js` ein. Verwende niemals den `service_role`-Key im Browser.
4. Starte einen lokalen Webserver im Repository, zum Beispiel `python3 -m http.server 8000`, und öffne `http://localhost:8000`.
5. In Supabase Auth muss die lokale und später produktive URL als erlaubte Redirect-/Site-URL eingetragen werden. Für den Produktivbetrieb die App ausschließlich über HTTPS bereitstellen.

## Zugriff, Einladungen und Schlüssel

Der QR-Code führt zur Anmeldeseite, enthält aber keinen geheimen Einladungscode. Die Registrierung akzeptiert ausschließlich einmalig nutzbare Einladungslinks, die ein Admin erzeugt. Jeder Link verfällt nach 7 Tagen oder unmittelbar nach seiner Verwendung. Nur der Hash des Links wird in Supabase gespeichert; das Klartext-Token wird nur an die eingeladene Person weitergegeben. Neue Konten bleiben zusätzlich bis zur persönlichen Admin-Freigabe gesperrt.

Anfragen werden vor dem Senden im Browser mit einem gemeinsamen ECDH-Schlüssel verschlüsselt (P-256, HKDF-SHA-256, AES-GCM); zusätzlich werden sie mit dem Absenderschlüssel signiert (ECDSA P-256). Supabase speichert nur den Chiffretext, öffentliche Schlüssel und Metadaten wie Absender, Produkt und Zeitpunkt. Der Browser legt private Schlüssel lokal in IndexedDB ab; sie werden nicht an Supabase übertragen. Es gibt absichtlich keine Wiederherstellung: Bei verlorenem Browser-Speicher oder Gerät sind die Nachrichten nicht mehr entschlüsselbar.

Vor der ersten Anfrage muss der Fingerabdruck des Anbieterschlüssels über einen unabhängigen Weg überprüft werden, zum Beispiel persönlich oder telefonisch. Admins sollten den Fingerabdruck von Mitgliedern ebenso unabhängig verifizieren. Ohne diesen Abgleich könnte ein kompromittierter Server öffentliche Schlüssel austauschen. Schlüssel-Fingerabdrücke sind daher Teil des Sicherheitsmodells.

Diese Funktion verschlüsselt nur den Anfrage-Nachrichtentext. Produktdaten, Kontodaten und Metadaten bleiben für den Server sichtbar. Die Implementierung ist kein Signal-Protokoll und bietet keine Forward Secrecy; sie ist ein erster geschützter Anfragekanal und sollte vor produktivem Einsatz unabhängig sicherheitsgeprüft werden. Ein kompromittierter Webserver, eingeschleuster JavaScript-Code, Schadsoftware oder Browser-Erweiterungen können Schlüssel oder Klartext auf dem Gerät abgreifen. Daher schützt die Verschlüsselung nicht vor kompromittierten Endgeräten oder der Auslieferung manipulierten App-Codes.

Aktiviere in Supabase Auth unbedingt die E-Mail-Bestätigung, verwende eine Mindestlänge von mindestens 12 Zeichen und erhöhe den Rate-Limit-Schutz für Auth-Anfragen. Schütze Admin-Konten mit einem starken, einzigartigen Passwort und Mehrfaktor-Authentifizierung. Die RLS-Regeln schützen Produktdaten und Anfragen auch dann, wenn jemand die Supabase-API direkt aufruft.

Für eine neue Datenbank führe `supabase/schema.sql` aus. Bei einer bestehenden Installation führe stattdessen `supabase/encrypted-inquiries-migration.sql` aus. Die Migration löscht alle bisherigen Anfragen samt Klartextnachrichten, da diese nicht nachträglich Ende-zu-Ende-verschlüsselt werden können. Danach müssen alle Mitglieder und Admins sich einmal auf ihrem jeweiligen Gerät anmelden, um lokale Schlüssel einzurichten.

Die aktuelle QR-Vorschau wird über einen QR-Bilddienst erzeugt und übermittelt ausschließlich die öffentliche URL der Anmeldeseite. Für eine vollständig lokale QR-Erzeugung sollte vor einem öffentlichen Rollout eine geprüfte QR-Bibliothek eingebunden werden.

## MVP-Umfang

- Konto erstellen und anmelden
- Admin-Freigabe für neue Mitglieder
- Produkt- und Dienstleistungskatalog mit Preisen
- Ende-zu-Ende-verschlüsselte Anfrage an den Anbieter ohne Online-Zahlung
- Admin kann Mitglieder freischalten, Produkte ergänzen und Anfragen ansehen
- QR-Code führt zum geschützten Anmelde-/Freigabeprozess

Die Supabase-URL und der anon key sind öffentliche Client-Konfiguration. Sicherheit entsteht durch Authentifizierung und die Datenbankrichtlinien; private Supabase-Schlüssel gehören niemals in dieses Frontend.
