<p align="center">
  <img src="public/img/logo.webp" alt="Relay" width="160">
</p>

<p align="center">Envoie notes, commandes, liens et fichiers entre tes appareils, sur ton réseau local. Sans cloud.</p>

---

## Fonctionnalités

- **Un grand bouton Envoyer** : par défaut, tout part dans la benne commune que tous les appareils reçoivent. Sélectionne une ou plusieurs machines en dessous pour cibler l'envoi.
- **Boîte** par appareil, avec des actions en un clic : copier, télécharger, ouvrir, marquer comme récupéré.
- **Archive partagée** : tout ce qui a été envoyé, par qui, à qui, et qui l'a récupéré. Chaque élément reste récupérable tant qu'il n'est pas supprimé, avec recherche et filtres.
- **Conservation de 30 jours**, puis suppression automatique. Les fichiers de plus de 1 Go sont supprimés dès que leurs destinataires les ont récupérés.
- **Temps réel, notifications, pastille et son** à la réception.
- **Glisser-déposer et ⌘V / Ctrl+V** n'importe où dans la fenêtre.
- **Appli installable** (Mac, Windows, Linux, Android), avec partage depuis Android, mini fenêtre de dépôt et fenêtre épinglée au premier plan.
- **Profil › Accessibilité** : la liste de tout ce que Relay peut faire sur l'appareil en cours, avec son état, pour l'activer ou le couper.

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
3. Colle ou dépose quelque chose, choisis éventuellement des destinataires, puis **Envoyer**.
4. Dans **Profil › Accessibilité**, vérifie ce qui est actif sur l'appareil.

**Raccourcis** : `⌘/Ctrl+Entrée` envoie · `1`–`9` sélectionne un appareil · `Entrée` récupère le premier élément de la boîte · `Échap` vide la zone d'envoi.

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
