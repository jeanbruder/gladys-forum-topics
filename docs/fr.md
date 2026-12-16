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

## Bon à savoir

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
