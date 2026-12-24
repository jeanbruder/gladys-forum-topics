# Forum Topics

Surveillez un forum depuis Gladys : un widget de tableau de bord liste les
derniers sujets, et un déclencheur de scène se déclenche pour chaque nouveau
sujet. Une scène peut alors vous notifier sur votre téléphone, l'annoncer à
voix haute, ou tout ce qu'une scène sait faire.

Nécessite Gladys 5.1 ou plus récent.

## Configuration

1. Ouvrez l'onglet **Configuration** de l'intégration.
2. Choisissez le **type de forum** :
   - **Discourse** : saisissez l'URL de base du forum, par exemple
     `https://community.gladysassistant.com`. L'intégration lit la liste
     publique des sujets, sans compte ni clé d'API.
   - **Flux RSS / Atom** : saisissez l'URL complète du flux qui liste les
     nouveaux sujets (phpBB, Flarum, WordPress et la plupart des forums en
     proposent un).
3. Réglez l'**intervalle de vérification** (5 minutes par défaut). Restez
   raisonnable avec le forum : quelques minutes suffisent.
4. Enregistrez, puis cliquez sur **Vérifier le forum maintenant** pour tester
   la connexion.

Sur un forum Discourse multilingue, la **langue des sujets** (français par défaut) s'applique aux titres et extraits.

Le forum doit être public : les forums privés qui exigent une connexion ne sont
pas pris en charge.

## Widget du tableau de bord

Ajoutez le widget **Sujets du forum** à un tableau de bord. Il affiche les
sujets les plus récents (titre, catégorie, auteur, date, badge « Nouveau » pour
les dernières 24 heures) et un lien pour ouvrir chacun. Le réglage **Sujets
affichés** du widget va de 1 à 8. Les liens ne sont affichés que pour les
forums en `https`.

## Scène : être notifié de chaque nouveau sujet

1. Créez une scène et ajoutez le déclencheur **Nouveau sujet du forum**
   (catégorie _Intégrations_). Vous pouvez le limiter à une catégorie ou à un
   auteur (noms exacts ; vide = tous).
2. Ajoutez une action, par exemple **Envoyer un message** avec le texte :

   `Nouveau sujet : {{triggerEvent.data.title}} ({{triggerEvent.data.url}})`

Variables disponibles : `title`, `url`, `category`, `author`, `created_at`,
`excerpt` (à lire sous la forme `{{triggerEvent.data.<nom>}}`).

## Sujets suivis (facultatif, Discourse uniquement)

Soyez notifié quand les sujets que votre compte du forum suit (surveillés ou
suivis) reçoivent de nouvelles réponses, avec un extrait de la dernière réponse.

1. **Reliez votre compte du forum** (sans ligne de commande), dans l'onglet
   **Configuration**, section « Sujets suivis » :
   - Cliquez sur **Connecter** : le forum s'ouvre dans un nouvel onglet. Connectez-vous
     si besoin, puis cliquez sur **Autoriser**.
   - Le forum affiche un bloc de texte (le code d'autorisation) : copiez-le en entier.
   - Revenez dans Gladys, cliquez sur **Terminer la liaison**, collez le code et validez.
     Le message confirme votre pseudo. La demande est valable une heure.
   - Le bouton **Délier mon compte** supprime la clé de l'intégration (vous pouvez aussi
     la révoquer dans les préférences du forum, onglet Applications).
   - Option avancée : coller une clé à la main dans **Clé API utilisateur**
     (`node scripts/discourse-user-api-key.mjs request https://votre-forum`).
2. Activez **Surveiller les sujets suivis** et enregistrez. Votre pseudo est
   retrouvé automatiquement pour que vos propres réponses ne notifient jamais (vous
   pouvez le forcer dans **Mon pseudo sur le forum**).
3. Ajoutez le widget **Sujets suivis** à un tableau de bord et utilisez le
   déclencheur de scène **Sujet suivi mis à jour** (filtres : catégorie, auteur
   de la réponse). Variables : `title`, `url` (ouvre le sujet à la dernière
   réponse), `category`, `author`, `created_at`, `new_posts`, `excerpt`.

Si la clé est refusée, l'écran de configuration l'indique et l'intégration
continue d'annoncer les nouveaux sujets. Si le forum refuse la demande de clé
utilisateur, demandez à son administrateur de l'autoriser, ou de vous fournir une
clé API administrateur (renseignez alors **Pseudo de l'API administrateur**).

## Bon à savoir

- **Nouveau sujet ou réponse ?** Dans les widgets, un nouveau sujet porte un badge bleu « Nouveau » et une réponse un badge vert « Réponse » (avec son auteur en sous-titre). Les deux tuiles au-dessus de la liste comptent les dernières 24 heures, avec les mêmes couleurs et les icônes de Gladys. Avec un compte du forum relié, le widget « Sujets du forum » liste aussi les réponses dans vos sujets suivis.
- **L'installation est silencieuse.** La première lecture enregistre
  seulement les sujets déjà présents : vous êtes notifié des sujets publiés
  ensuite, jamais des sujets existants.
- Changer l'URL ou le type du forum relance une nouvelle base silencieuse.
- Seuls les sujets créés dans les 7 derniers jours peuvent être annoncés : un
  vieux sujet désépinglé ou déplacé ne déclenche pas de notification.
- Au plus 10 notifications par vérification ; après une longue panne, seuls les
  plus récents sont annoncés.
- Si le forum est injoignable, l'écran de configuration en indique la raison et
  l'intégration réessaie à l'intervalle suivant.
- Les sujets suivis sont ceux que vous surveillez ou suivez ; les sujets que
  vous avez créés sont en général surveillés aussi. Un sujet que vous commencez
  à suivre est enregistré silencieusement : seules ses réponses suivantes notifient.
- Votre clé API est stockée par Gladys, envoyée uniquement en `https`, et jamais
  vers une redirection. Une clé API utilisateur inutilisée longtemps est révoquée
  par le forum (180 jours par défaut) ; l'intégration l'utilise à chaque vérification.
- L'extrait est fait au mieux : s'il est illisible, la notification part sans lui.
