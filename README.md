# Blackjack ze znajomymi

Gra w blackjacka przez przeglądarkę z automatycznym krupierem. Znajomi wchodzą przez zwykły link, bez logowania i bez kont.

## Uruchomienie lokalne (test)

```bash
npm install
npm start
```

Otwórz http://localhost:3000. Żeby przetestować grę kilku osób, otwórz drugą kartę w trybie incognito.

## Wersja dla znajomych przez internet

Serwer musi być dostępny z internetu. Masz dwie opcje.

### A) Twój serwer / homelab

```bash
npm install
PORT=3000 npm start
# albo na stałe:  npm i -g pm2 && pm2 start server.js --name blackjack
```

- Otwórz port 3000 na routerze albo wystaw grę przez reverse proxy.
- Przy nginx dodaj obsługę WebSocketów, inaczej stół się nie połączy:

```nginx
location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $host;
}
```

### B) Darmowy hosting: Render.com

1. Wrzuć ten folder na GitHuba (może być prywatne repo).
2. Na render.com: **New → Web Service** i wybierz repo.
3. Ustaw Build Command `npm install`, Start Command `npm start`, plan Free.
4. Po deployu dostaniesz link `https://twoja-nazwa.onrender.com` i ten link wysyłasz znajomym.

Darmowy plan usypia serwer po bezczynności, więc pierwsze wejście może potrwać do około minuty.

## Jak grać

- Kliknij **Kopiuj link** i wyślij go znajomym.
- **Nowy prywatny stół** tworzy osobny stół z własnym linkiem (`?stol=kod`).
- Każdy zaczyna z 1000 żetonów. Kto zbankrutuje, dostaje nowe 1000 przy kolejnym rozdaniu.
- Krupier rozdaje sam kilka sekund po tym, jak ktoś usiądzie, dobiera do 16 i stoi od 17. Blackjack płaci 3:2.
- Na ruch jest 30 sekund, potem następuje automatyczny stop.

## Ustawienia

Czasy i saldo startowe zmienisz na górze `server.js`: `DEAL_MS`, `TURN_MS`, `START_BAL`, `MAX_SEATS`.

Salda trzymane są w pamięci serwera. Restart je zeruje, a pusty stół znika po 30 minutach.
