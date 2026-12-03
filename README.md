# 🖥️ Desktop Remoto (Node.js) — assistenza remota dal browser

**Il cliente apre un link, scrive un codice e condivide il SUO schermo; tu (l'host) lo vedi in diretta.** Il cliente non scarica né installa nulla.

- **Backend**: Node.js + Express + WebSocket (`backend/`)
- **Frontend**: HTML + CSS + JavaScript puri (`frontend/`)
- Video in **WebRTC** direttamente dal browser del cliente al tuo
- Il cliente **sceglie cosa condividere** e può interrompere quando vuole

## Due modalità di condivisione

| Modalità | Cosa fa il cliente | Cosa puoi fare tu |
|---|---|---|
| **Scheda del browser** (nuova) | sceglie una scheda in Chrome/Edge 136+ | vedere + **scorrere con la rotella** + **zoom +/−/100%** sulla scheda |
| **Schermo intero** | sceglie lo schermo | solo vedere |

> ⚠️ **Limite dei browser**: un sito web **non può** muovere il mouse né usare la tastiera di un altro PC.
> Lo scorrimento e lo zoom funzionano grazie alla *Captured Surface Control API* (Chrome/Edge 136+), solo su una **scheda** condivisa.
> Il browser del cliente chiede il permesso di controllo subito dopo quello di condivisione: il cliente deve consentire entrambi.
> Per il controllo completo (click e tastiera) il cliente deve usare un programma esterno
> (es. Assistenza rapida di Windows, già inclusa: Win+Ctrl+Q).

## Uso rapido

```
cd backend
npm install
cp .env.example ../.env     # opzionale
npm start
```

1. Apri il pannello host (`http://localhost:<PORT+1>/host`): trovi link e codice OTP.
2. Il cliente apre il link, scrive il codice e preme **"Condividi una scheda del browser"**.
3. Nel tuo pannello compaiono i tasti **Zoom −/100%/Zoom +**; con la **rotella** sul video scorri la scheda del cliente.

Il resto (HTTPS, `.env`, sicurezza, cestino) è invariato rispetto alla versione precedente.

## Controllo completo (click e tastiera)

- La pagina del cliente mostra le istruzioni di **Assistenza rapida di Windows** (Win+Ctrl+Q), già inclusa e senza download.

## Chat

- Chat testuale tra tecnico e cliente (max 500 caratteri a messaggio), sia nella pagina del cliente sia nel pannello host.
- Durante la condivisione sul video dell'host c'è il pulsante **💬 Chat** con il contatore dei messaggi non letti.
- **Spunte stile WhatsApp**, in entrambe le direzioni e tutte automatiche (il destinatario non deve fare nulla): `…` invio, `✓` arrivato al server, `✓✓` consegnato alla pagina del destinatario, `✓✓` blu **Letto** quando la pagina è in primo piano (per il tecnico, con la chat visibile). I messaggi non vengono messi in coda: se l'altro non è collegato non vengono inviati.
- I messaggi passano dal server solo in transito: **non vengono salvati** e spariscono quando la sessione finisce.

## Come funziona il controllo

- Il cliente apre un RTCDataChannel `control` insieme al video (tutto peer-to-peer, non passa dal server).
- L'host invia solo messaggi `wheel` (coordinate normalizzate + delta) e `zoom` (±1 / reset).
- Il browser del cliente li applica con `CaptureController.sendWheel()` e `setZoomLevel()`, e solo sulla scheda condivisa.
- Il cliente vede sempre l'indicatore di condivisione del browser e può fermare tutto in ogni momento.
