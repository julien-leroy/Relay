<p align="center">
  <img src="public/img/logo.webp" alt="Relay" width="160">
</p>

<p align="center">Envoie notes, commandes, liens et fichiers entre tes appareils, sur ton réseau local. Sans cloud.</p>

---

## Fonctionnalités

- **Envoi ciblé** : à un appareil précis ou à tous.
- **Boîte** : un clic copie la commande, ouvre le lien, copie l'image ou télécharge le fichier.
- **Archive de 30 jours**, puis suppression automatique. Les fichiers de plus de 1 Go sont supprimés dès leur récupération.
- **Temps réel et notifications** sur chaque appareil.
- **Glisser-déposer et ⌘V / Ctrl+V** n'importe où dans la fenêtre.
- **Appli installable** (Mac, Windows, Linux, Android), avec partage depuis Android, mini fenêtre de dépôt et fenêtre épinglée au premier plan.

## Démarrage

Prérequis : Node.js 18+ et un reverse proxy HTTPS (Caddy par exemple).

```bash
npm install
npm start
```

Relay écoute sur `127.0.0.1:8787` et stocke ses données dans `data/`.

## HTTPS

Obligatoire pour le presse-papiers, l'installation de l'appli et les notifications. Exemple avec Caddy dans [`deploy/Caddyfile.example`](deploy/Caddyfile.example) :

```caddy
relay.mondomaine.fr {
	reverse_proxy 127.0.0.1:8787
}
```

Sans nom de domaine, utilise `tls internal` et installe le certificat racine de Caddy sur chaque appareil.

## Utilisation

1. Ouvre l'adresse de Relay dans Chrome ou Edge sur chaque appareil, puis donne-lui un nom.
2. Installe l'appli depuis le navigateur et active les notifications.
3. Colle ou dépose quelque chose, puis clique sur l'appareil destinataire.

**Raccourcis** : `1`–`9` envoie à l'appareil correspondant · `⌘/Ctrl+Entrée` renvoie au dernier destinataire · `Entrée` récupère le premier élément · `Échap` vide la zone d'envoi.

## Configuration

| Variable | Défaut | Rôle |
|---|---|---|
| `RELAY_PORT` | `8787` | Port d'écoute |
| `RELAY_HOST` | `127.0.0.1` | Adresse d'écoute |
| `RELAY_DATA_DIR` | `./data` | Base SQLite et fichiers |
| `RELAY_RETENTION_DAYS` | `30` | Durée de conservation |
| `RELAY_BIG_FILE_BYTES` | `1073741824` | Seuil de suppression immédiate |
| `RELAY_VAPID_SUBJECT` | `mailto:relay@example.com` | Contact pour les notifications push |

Exemple : `RELAY_PORT=9000 npm start`

## Sécurité

Relay est conçu pour un réseau local de confiance : pas de mot de passe, un jeton par appareil. Ne l'expose pas sur Internet ; pour un accès à distance, passe par un VPN (WireGuard, Tailscale).

## Licence

[MIT](LICENSE)
