# Teostusjoonis

Veebirakendus PDF-jooniste märgistamiseks ja muudatuste kommenteerimiseks.

Avalik rakendus: https://praemuna.github.io/teostusjoonis/

Veebirakenduse MVP PDF-jooniste muudatuste märkimiseks.

## Käivitamine

```powershell
pnpm install
pnpm dev
```

Seejärel ava terminalis näidatud kohalik aadress.

## Supabase'i esmane seadistus

1. Ava Supabase Dashboardis **SQL Editor**.
2. Kopeeri sinna kogu faili `supabase/schema.sql` sisu ja vajuta **Run**.
3. Ava **Authentication → Users**, vali **Add user** ja loo enda kasutaja.
4. Ava Auth seadetes **Sign In / Providers** ja lülita **Allow new users to sign up** välja.
5. Logi rakendusse loodud e-posti ja parooliga.

Ühenduse avalikud väärtused asuvad lokaalses `.env.local` failis. Fail on `.gitignore` nimekirjas.
Vercelisse lisatakse samad väärtused keskkonnamuutujatena:

- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_PUBLISHABLE_KEY`

## Praegune töövoog

- lae üks või mitu PDF-i;
- vaheta PDF-e alumiste sakkidega ja PDF-i lehti lehereal;
- loo ülemiselt realt muudatused 1, 2, 3 jne;
- vajuta „Märgi ala“ ja vali jooniselt piirkond;
- vali joon, nool, ristkülik või ring ning joonista tekkinud snipile;
- lisa kommentaar muudatuse kaardile.

PDF-id salvestatakse privaatsesse Supabase Storage `drawings` hoidlasse. Projektid, muudatused,
kirjed, kommentaarid ja kujundid salvestatakse Supabase Postgres andmebaasi RLS õigustega.
