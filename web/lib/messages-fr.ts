import { commercialFrench } from "./commercial-messages-fr";
import { workspaceApprovalFrench } from "./workspace-approval-messages-fr";
import { publicFrench } from "./public-messages-fr";
import { sandboxHttpFrench } from "./sandbox-http-messages-fr";
import { providerFrench } from "./provider-messages-fr";
import { flowSettingsFrench } from "./flow-settings-messages-fr";
import { studioGuideFrench } from "./studio-guide-messages-fr";
import { scopedProductionFrench } from "./scoped-production-messages-fr";
import { managedConnectionFrench } from "./managed-connection-messages-fr";

export const frenchMessages: Record<string, string> = {
  ...managedConnectionFrench,
  Connections: "Connexions",
  "Used in 1 step": "Utilisée dans 1 étape",
  "Used in {0} steps": "Utilisée dans {0} étapes",
  "Manage API actions and messaging channels. Saving never publishes.":
    "Gérez les actions API et les canaux de messagerie. L’enregistrement ne publie jamais.",
  "Deployment-managed": "Gérée au déploiement",
  "Endpoints, credentials and bindings are managed by your deployment operator, not in Studio. Binding status is not verified here.":
    "Les points d’accès, identifiants et liaisons sont gérés par votre opérateur de déploiement, et non dans Studio. L’état des liaisons n’est pas vérifié ici.",
  "HTTP API": "API HTTP",
  "Managed action": "Action gérée",
  "Managed action details": "Détails de l’action gérée",
  "No description provided.": "Aucune description fournie.",
  "Operation version {0}": "Version de l’opération {0}",
  "Operation ID": "ID de l’opération",
  Inputs: "Entrées",
  Outputs: "Sorties",
  Required: "Obligatoire",
  Optional: "Facultatif",
  "No fields.": "Aucun champ.",
  "Allowed values: {0}": "Valeurs autorisées : {0}",
  "Usage in this flow": "Utilisation dans ce flux",
  "Used by {0} action steps in this working copy.":
    "Utilisée par {0} étapes d’action dans cette copie de travail.",
  "Use Connect on a node to select this action and configure its input, output and routing mappings. Editing requires permission and changes only the working copy; saving never publishes.":
    "Utilisez Connecter à un nœud pour sélectionner cette action et configurer ses correspondances d’entrée, de sortie et de routage. La modification nécessite une autorisation et ne change que la copie de travail ; l’enregistrement ne publie jamais.",
  "Read-only access. You can inspect this action; editing requires permission.":
    "Accès en lecture seule. Vous pouvez consulter cette action ; sa modification nécessite une autorisation.",
  "Configuration: protected operation or native-channel workflow settings for this tenant/app.":
    "Configuration : paramètres protégés des opérations ou du workflow de canal natif pour cet espace/application.",
  "Changing inputs or outputs requires a new contract version and matching deployment bindings; published versions stay unchanged.":
    "La modification des entrées ou sorties nécessite une nouvelle version de contrat et les liaisons de déploiement correspondantes ; les versions publiées restent inchangées.",
  "Input and output contracts (read-only)":
    "Contrats d’entrée et de sortie (lecture seule)",
  "Hide mock response settings": "Masquer les paramètres de réponse fictive",
  "Mock response settings": "Paramètres de réponse fictive",
  "Shared API connector: {0}": "Connecteur API partagé : {0}",
  "Show individual API steps": "Afficher les étapes API individuelles",
  "Group API calls": "Regrouper les appels API",
  "API links": "Liens API",
  "API links: Selected": "Liens API : sélectionnés",
  "API links: All": "Liens API : tous",
  "API links: Hidden": "Liens API : masqués",
  "Include failure routes": "Inclure les chemins d’échec",
  "Show minimap": "Afficher la mini-carte",
  "{0} · API: {1}": "{0} · API : {1}",
  "Inspect API call: {0}": "Examiner l’appel API : {0}",
  "{0} actions · {1} calls": "{0} actions · {1} appels",
  "Auto-arrange": "Organiser automatiquement",
  "Arranging canvas...": "Organisation du canevas...",
  "The menu changed while arranging. Try again.":
    "Le menu a changé pendant l’organisation. Réessayez.",
  "Could not arrange the canvas. Your layout has not changed.":
    "Impossible d’organiser le canevas. Votre disposition n’a pas changé.",
  "On failure: {0}": "En cas d’échec : {0}",
  "Incoming steps": "Étapes entrantes",
  "Close incoming steps": "Fermer les étapes entrantes",
  "From {0}: {1}": "Depuis {0} : {1}",
  "Outgoing steps": "Étapes sortantes",
  "Close outgoing steps": "Fermer les étapes sortantes",
  "To {0}: {1}": "Vers {0} : {1}",
  "Create output variable": "Créer une variable de sortie",
  "Create output variable for {0}": "Créer une variable de sortie pour {0}",
  "Activate shared variables in Settings before creating array output variables.":
    "Activez les variables partagées dans les paramètres avant de créer des variables de sortie de type tableau.",
  "Incompatible variable {0}": "Variable incompatible {0}",
  "Import menu": "Importer un menu",
  "Export menu": "Exporter le menu",
  "Close import": "Fermer l’importation",
  "Studio file": "Fichier Studio",
  "Choose a .studio.json file (up to 800 KB). Import creates a new saved draft in this app. Nothing is published or executed.":
    "Choisissez un fichier .studio.json (800 Ko maximum). L’importation crée un nouveau brouillon enregistré dans cette application. Rien n’est publié ni exécuté.",
  "Choose a .studio.json file.": "Choisissez un fichier .studio.json.",
  "The Studio file must be at most 800 KB.":
    "Le fichier Studio ne doit pas dépasser 800 Ko.",
  "This Studio file uses schema {0}, which this Studio does not support. Update Studio and Runtime before importing it.":
    "Ce fichier Studio utilise le schéma {0}, que cette version de Studio ne prend pas en charge. Mettez Studio et Runtime à jour avant de l’importer.",
  "An experience is required.": "Une expérience est requise.",
  "Choose a valid .studio.json experience document.":
    "Choisissez un document d’expérience .studio.json valide.",
  "Replace my unsaved menu changes after the new draft is saved":
    "Remplacer mes modifications de menu non enregistrées après l’enregistrement du nouveau brouillon",
  "Validate and save draft": "Valider et enregistrer le brouillon",
  "Menu imported as a new saved draft. Nothing has been published.":
    "Menu importé dans un nouveau brouillon enregistré. Rien n’a été publié.",
  "Studio file exported. Unsaved changes remain unsaved.":
    "Fichier Studio exporté. Les modifications non enregistrées restent non enregistrées.",
  "Reconfigure API connections in this app: {0}":
    "Reconfigurez les connexions API dans cette application : {0}",
  "API connections could not be checked. Verify them in Connections.":
    "Les connexions API n’ont pas pu être vérifiées. Vérifiez-les dans Connexions.",
  ...scopedProductionFrench,
  "UAT payment retry requested (previous request not sent)":
    "Nouvel essai de paiement UAT demandé (demande précédente non envoyée)",
  "UAT payment request recorded": "Demande de paiement UAT enregistrée",
  "UAT payment outcome uncertain — awaiting automatic confirmation":
    "Résultat du paiement UAT incertain — en attente de confirmation automatique",
  "UAT payment request not sent": "Demande de paiement UAT non envoyée",
  "UAT payment pending": "Paiement UAT en attente",
  "UAT payment verification requested": "Vérification du paiement UAT demandée",
  "Automatic UAT payment status check requested":
    "Contrôle automatique du statut du paiement UAT demandé",
  "Automatic UAT payment checks paused after unavailable reads — a matching provider callback resumes them automatically":
    "Contrôles automatiques du paiement UAT suspendus après des lectures indisponibles — une notification correspondante du prestataire les relance automatiquement",
  "Automatic UAT payment checks paused or slowed — recovery follows the connection policy: scheduled merchant API checks or matching provider callbacks":
    "Contrôles automatiques du paiement UAT suspendus ou espacés — la reprise suit la politique de connexion : contrôles planifiés de l’API du marchand ou notifications correspondantes du prestataire",
  "UAT payment callback received — sender not authenticated":
    "Notification de paiement UAT reçue — origine non authentifiée",
  "Unsigned UAT payment callback: paid (test only)":
    "Notification de paiement UAT non signée : payé (test uniquement)",
  "Unsigned UAT payment callback: failed":
    "Notification de paiement UAT non signée : échec",
  "UAT payment callback conflict — recorded result preserved":
    "Conflit de notification de paiement UAT — résultat enregistré conservé",
  "Payment receipt delivery uncertain — reconciliation required":
    "Livraison du reçu de paiement incertaine — rapprochement nécessaire",
  "Payment receipt recorded by recipient":
    "Reçu de paiement enregistré par le destinataire",
  "UAT payment verification: paid (test only)":
    "Vérification du paiement UAT : payé (test uniquement)",
  "UAT payment verification: pending":
    "Vérification du paiement UAT : en attente",
  "UAT payment verification: failed": "Vérification du paiement UAT : échec",
  "UAT verification disagrees with the recorded payment":
    "La vérification UAT diffère du paiement enregistré",
  "UAT payment verification unavailable — outcome unconfirmed":
    "Vérification du paiement UAT indisponible — résultat non confirmé",
  "Continue with email": "Continuer avec une adresse e-mail",
  "Email sign-in": "Connexion par e-mail",
  "Email address": "Adresse e-mail",
  "Verification code": "Code de vérification",
  "Send verification code": "Envoyer le code de vérification",
  "Verify and continue": "Vérifier et continuer",
  "Enable email sign-in": "Activer la connexion par e-mail",
  "Send a new code": "Envoyer un nouveau code",
  "Resend in {0}s": "Renvoyer dans {0}s",
  "Change email": "Changer d’adresse e-mail",
  "This code has expired. Request a new code.":
    "Ce code a expiré. Demandez un nouveau code.",
  "If this address is eligible, an 8-digit code will arrive at {0}. It expires in 10 minutes.":
    "Si cette adresse est éligible, vous recevrez un code à 8 chiffres à {0}. Il expire dans 10 minutes.",
  "The code could not be sent. Check the email address, wait a minute and try again.":
    "Le code n’a pas pu être envoyé. Vérifiez l’adresse e-mail, patientez une minute et réessayez.",
  "The code could not be verified. Check it or request a new one.":
    "Le code n’a pas pu être vérifié. Vérifiez-le ou demandez-en un nouveau.",
  "Use Google or email to create your account and a private Sandbox workspace. No invitation or payment details required.":
    "Utilisez Google ou votre adresse e-mail pour créer votre compte et un espace bac à sable privé. Aucune invitation ni information de paiement requise.",
  "Use Google or email to access your Developer workspace.":
    "Utilisez Google ou votre adresse e-mail pour accéder à votre espace développeur.",
  "Already use Google? Sign in with Google, then enable Email sign-in to keep your existing workspace.":
    "Vous utilisez déjà Google ? Connectez-vous avec Google, puis activez la connexion par e-mail pour conserver votre espace existant.",
  "Enter the email address already registered on your account. This enables email sign-in without creating another workspace.":
    "Saisissez l’adresse e-mail déjà enregistrée sur votre compte. Cela active la connexion par e-mail sans créer un autre espace.",
  "Email sign-in is enabled for your existing account and workspace.":
    "La connexion par e-mail est activée pour votre compte et votre espace existants.",
  or: "ou",
  "Node type": "Type de nœud",
  "Confirm node type change": "Confirmer le changement de type de nœud",
  "Change node type": "Changer le type de nœud",
  "Keep current type": "Conserver le type actuel",
  "Changing type replaces choices, conditions, API mappings and other type-specific settings. Incoming connections, step name, message and position are kept where compatible. Review the new outgoing routes before applying.":
    "Changer de type remplace les choix, conditions, associations API et autres réglages propres au type. Les connexions entrantes, le nom, le message et la position sont conservés lorsqu’ils sont compatibles. Vérifiez les nouvelles routes sortantes avant d’appliquer.",
  "Choose another shared Goodbye step before changing its type.":
    "Choisissez une autre étape de fin partagée avant de changer son type.",
  "Add another End step before changing to a routed type.":
    "Ajoutez une autre étape de fin avant de choisir un type avec des routes.",
  "Configure an API capability to use an API action.":
    "Configurez une capacité API pour utiliser une action API.",
  "Native USSD · release candidate":
    "USSD natif · candidat à la mise en production",
  "Create a binding candidate for this immutable publication. Operator approval, provider configuration and commercial admission are required before carrier execution. This does not allocate a shortcode.":
    "Créez une association candidate pour cette publication immuable. L’approbation de l’opérateur, la configuration du fournisseur et l’admission commerciale sont requises avant toute exécution via l’opérateur télécom. Aucun code court n’est attribué.",
  "Published version {0}": "Version publiée {0}",
  "Carrier service key": "Clé de service de l’opérateur télécom",
  "Create USSD release candidate":
    "Créer un candidat USSD à la mise en production",
  "Release candidate saved · not execution approval":
    "Candidat enregistré · ne vaut pas autorisation d’exécution",
  "Binding ID": "Identifiant de l’association",
  ...publicFrench,
  ...commercialFrench,
  ...sandboxHttpFrench,
  ...providerFrench,
  ...flowSettingsFrench,
  ...studioGuideFrench,
  "Build and test your apps in Sandbox":
    "Créez et testez vos applications dans le bac à sable",
  "Only a Servinexa operator can make an app live in Production.":
    "Seul un opérateur Servinexa peut mettre une application en production.",
  "Production access: ": "Accès à la production : ",
  "Contact Servinexa when you are ready to go live.":
    "Contactez Servinexa lorsque vous êtes prêt à passer en production.",
  "Build and test in Sandbox. Contact Servinexa when you are ready to go live.":
    "Créez et testez dans le bac à sable. Contactez Servinexa lorsque vous êtes prêt à passer en production.",
  ...workspaceApprovalFrench,
  Developer: "Développeur",
  "This workspace has no apps yet. Create the first app with its developer account.":
    "Cet espace n’a pas encore d’application. Créez la première avec son compte développeur.",
  "Publishing requires this workspace’s developer account and publication permission.":
    "La publication nécessite le compte développeur de cet espace et l’autorisation de publier.",
  "Production promotion requires this workspace’s developer account.":
    "La promotion en production nécessite le compte développeur de cet espace.",
  "Changing availability requires this workspace’s developer account. You can inspect the status and history.":
    "La modification de la disponibilité nécessite le compte développeur de cet espace. Vous pouvez consulter l’état et l’historique.",
  "Changing website connections requires this workspace’s developer account.":
    "La modification des connexions Web nécessite le compte développeur de cet espace.",
  "Changing app metadata requires this workspace’s developer account.":
    "La modification des métadonnées de l’application nécessite le compte développeur de cet espace.",
  "Changing app metadata or activation status requires this workspace’s developer account.":
    "La modification des métadonnées ou de l’état d’activation de l’application nécessite le compte développeur de cet espace.",
  "Failed deliveries retry automatically. After five failed attempts, they are marked dead. An explicit retry requires this workspace’s developer account.":
    "Les livraisons échouées sont réessayées automatiquement. Après cinq échecs, elles sont arrêtées. Une nouvelle tentative explicite nécessite le compte développeur de cet espace.",
  "Read-only access: explanations are available when AI is configured; generating and applying proposals requires write permission.":
    "Accès en lecture seule : les explications sont disponibles lorsque l’IA est configurée ; générer et appliquer des propositions nécessite une autorisation d’écriture.",
  "Save a draft. Publication requires explicit confirmation from the workspace’s developer account.":
    "Enregistrez un brouillon. La publication nécessite une confirmation explicite du compte développeur de l’espace.",
  "Read-only access. Connector and workflow changes require write permission.":
    "Accès en lecture seule. La modification des connecteurs et workflows nécessite une autorisation d’écriture.",
  Environment: "Environnement",
  Language: "Langue",
  Sandbox: "Bac à sable",
  Preview: "Aperçu",
  "No business documents required for sandbox testing":
    "Aucun document d’entreprise requis pour les essais en bac à sable",
  "Create, save and publish sandbox versions, then run mock Studio preview. No public channels, real providers or external API calls.":
    "Créez, enregistrez et publiez des versions en bac à sable, puis testez l’aperçu simulé du Studio. Aucun canal public, fournisseur réel ou appel d’API externe.",
  "Build, save and publish Sandbox workflows. Use the phone simulator for simulated runs, or Real API testing for authorized API calls with isolated test credentials and bounded usage. Channels and Production need separate approval.":
    "Créez, enregistrez et publiez des workflows en bac à sable. Utilisez le simulateur téléphonique pour les simulations, ou les tests d’API réelles pour les appels autorisés avec des identifiants de test isolés et un usage limité. Les canaux et la production nécessitent une approbation distincte.",
  "Workspace business verification and separate Servinexa approval are required for production. Verify once per workspace, not per app, version or channel; current status is rechecked. Publication does not authorize execution.":
    "La production exige la vérification d’entreprise de l’espace client et une approbation Servinexa distincte. La vérification est unique par espace client, et non par application, version ou canal ; son statut actuel est contrôlé. La publication n’autorise pas l’exécution.",
  "Complete provider onboarding and contracts directly with your channel provider. Servinexa validates technical connections and production authorization.":
    "Effectuez les démarches d’adhésion et les contrats directement auprès de votre fournisseur de canal. Servinexa valide les connexions techniques et l’autorisation d’exécution en production.",
  "Workspace verification is reused, not repeated for each promotion. Complete provider onboarding directly with your channel provider.":
    "La vérification de l’espace client est réutilisée, sans être répétée à chaque promotion. Effectuez les démarches d’adhésion directement auprès de votre fournisseur de canal.",
  "Verify your business once for this workspace before production. Verification is reused across apps, versions and channels; its current status is rechecked. Sandbox testing needs no business documents.":
    "Vérifiez votre entreprise une fois pour cet espace client avant la production. La vérification est réutilisée pour les applications, versions et canaux ; son statut actuel est contrôlé. Les essais en bac à sable ne nécessitent aucun document d’entreprise.",
  "Current evidence and explicit Servinexa approval are required before production execution.":
    "Des justificatifs à jour et une approbation Servinexa explicite sont requis avant toute exécution en production.",
  "Promote an immutable sandbox version from Versions / Audit to create a production draft.":
    "Promouvez une version immuable du bac à sable depuis Versions / Audit pour créer un brouillon de production.",
  "Sandbox workspace": "Espace de travail en bac à sable",
  "Build and test before going live":
    "Créez et testez avant la mise en service",
  "Open phone simulator": "Ouvrir le simulateur téléphonique",
  "Promote to production": "Promouvoir en production",
  "Promote to production: version {0}":
    "Promouvoir en production : version {0}",
  "Only tenant admins can promote versions to production.":
    "Seuls les administrateurs de l’espace client peuvent promouvoir des versions en production.",
  "Complete workspace business verification before promoting to production.":
    "Complétez la vérification d’entreprise de l’espace client avant la promotion en production.",
  "Business documents are unavailable. Production promotion is blocked; sandbox testing remains available.":
    "Les documents d’entreprise sont indisponibles. La promotion en production est bloquée ; les essais en bac à sable restent disponibles.",
  "Only an immutable sandbox version can be promoted to its production counterpart.":
    "Seule une version immuable du bac à sable peut être promue vers son application de production.",
  "The selected version cannot be promoted. Refresh Versions / Audit and try again.":
    "La version sélectionnée ne peut pas être promue. Actualisez Versions / Audit, puis réessayez.",
  "Sandbox version {0}": "Version {0} du bac à sable",
  "Copies only this immutable version’s definition, capability contracts and canvas into a production draft. Bindings, integrations, credentials, sessions, customer data and approvals are not copied.":
    "Copie uniquement la définition, les contrats de capacités et le canevas de cette version immuable dans un brouillon de production. Les liaisons, intégrations, identifiants, sessions, données client et approbations ne sont pas copiés.",
  "Nothing is published or activated. Current business verification, separate Servinexa approval and production channel permissions remain required. Your current canvas stays unchanged.":
    "Rien n’est publié ni activé. La vérification d’entreprise à jour, l’approbation Servinexa distincte et les autorisations des canaux de production restent requises. Votre canevas actuel reste inchangé.",
  "Promotion reason": "Motif de la promotion",
  "Promoting…": "Promotion en cours…",
  "Create production draft": "Créer le brouillon de production",
  "Production draft ready. Nothing was published or activated; your current canvas is unchanged.":
    "Brouillon de production prêt. Rien n’a été publié ni activé ; votre canevas actuel est inchangé.",
  "Application promoted to production draft":
    "Application promue en brouillon de production",
  "Promotion details": "Détails de la promotion",
  "Source application ID": "ID de l’application source",
  "Source version ID": "ID de la version source",
  "Source fingerprint": "Empreinte de la source",
  "Production draft ID": "ID du brouillon de production",
  "Production promotion": "Promotion en production",
  "Complete business verification and obtain approval before creating a production release. Sandbox testing needs no business documents.":
    "Complétez la vérification d’entreprise et obtenez l’approbation avant de créer une version de production. Les essais en bac à sable ne nécessitent aucun document d’entreprise.",
  "Production verification documents are not enabled by the platform operator. Sandbox testing remains available.":
    "Les documents de vérification de production ne sont pas activés par l’opérateur. Les essais en bac à sable restent disponibles.",
  "App availability": "Disponibilité de l’application",
  "App availability restored": "Disponibilité de l’application rétablie",
  "App availability paused": "Disponibilité de l’application suspendue",
  "App unpublished": "Application dépubliée",
  "Version availability restored": "Disponibilité de la version rétablie",
  "Version availability paused": "Disponibilité de la version suspendue",
  "Version unpublished": "Version dépubliée",
  "Version ID": "Identifiant de version",
  "Availability controls are unavailable. Reload the workspace to try again.":
    "Les contrôles de disponibilité sont indisponibles. Rechargez l’espace de travail pour réessayer.",
  "App availability updated": "Disponibilité de l’application modifiée",
  "Version availability updated": "Disponibilité de la version modifiée",
  "Published version availability": "Disponibilité de la version publiée",
  "Availability scope": "Portée de la disponibilité",
  "Availability change": "Changement de disponibilité",
  "{0} → {1}": "{0} → {1}",
  "Manage availability: version changed {0}":
    "Gérer la disponibilité : version modifiée le {0}",
  "Version {0} availability": "Disponibilité de la version {0}",
  Available: "Disponible",
  Unpublished: "Dépublié",
  unpublished: "dépublié",
  "Pause availability": "Suspendre la disponibilité",
  "Resume availability": "Reprendre la disponibilité",
  "Restore availability": "Rétablir la disponibilité",
  Unpublish: "Dépublier",
  "Manage availability": "Gérer la disponibilité",
  "Manage availability: version {0}": "Gérer la disponibilité : version {0}",
  "Reload availability": "Recharger la disponibilité",
  "Loading availability…": "Chargement de la disponibilité…",
  "Updating availability…": "Mise à jour de la disponibilité…",
  "Confirm: {0}": "Confirmer : {0}",
  "{0} — {1}": "{0} — {1}",
  "Channel bindings: {0}": "Liaisons de canaux : {0}",
  "Latest publication": "Dernière publication",
  "Latest publication: v{0}": "Dernière publication : v{0}",
  "Last availability change": "Dernier changement de disponibilité",
  "Last reason": "Dernier motif",
  "No reason recorded": "Aucun motif enregistré",
  "Reason for availability change": "Motif du changement de disponibilité",
  "Required, up to 2,000 characters. Recorded in audit history.":
    "Obligatoire, 2 000 caractères maximum. Enregistré dans le journal d’audit.",
  "{0} / {1} characters": "{0} / {1} caractères",
  "Only admins can change app metadata.":
    "Seuls les administrateurs peuvent modifier les métadonnées de l’application.",
  "Only tenant admins can change availability. You can inspect the status and history.":
    "Seuls les administrateurs du compte peuvent modifier la disponibilité. Vous pouvez consulter l’état et l’historique.",
  "Publish a version before managing availability. Saving a draft does not publish it.":
    "Publiez une version avant de gérer la disponibilité. Enregistrer un brouillon ne le publie pas.",
  "Publication stores an immutable version. Serving availability is a separate control, not production activation.":
    "La publication conserve une version immuable. La disponibilité du service est un contrôle distinct, pas une activation en production.",
  "Requests may proceed only when binding, authentication and still-valid production approval requirements also pass. Available does not mean production is activated.":
    "Les requêtes ne sont autorisées que si les exigences de liaison, d’authentification et d’approbation de production toujours valide sont aussi satisfaites. Disponible ne signifie pas que la production est activée.",
  "New channel sessions are blocked. Already admitted conversations may continue.":
    "Les nouvelles sessions de canal sont bloquées. Les conversations déjà admises peuvent continuer.",
  "New and existing channel requests are blocked. Already admitted in-flight operations cannot be cancelled.":
    "Les requêtes de canal nouvelles et existantes sont bloquées. Les opérations en cours déjà admises ne peuvent pas être annulées.",
  "Parent app availability: {0}":
    "Disponibilité de l’application parente : {0}",
  "App-level restrictions override this version’s availability. Changing this version never changes the app or other versions.":
    "Les restrictions de l’application priment sur la disponibilité de cette version. Modifier cette version ne modifie jamais l’application ni les autres versions.",
  "This applies to every published version of this app. A version’s own restrictions still apply.":
    "Cela s’applique à toutes les versions publiées de cette application. Les restrictions propres à chaque version restent applicables.",
  "Existing bindings are retained. Only still-valid approvals remain applicable; restoring availability does not publish a version or grant production permission.":
    "Les liaisons existantes sont conservées. Seules les approbations toujours valides restent applicables ; rétablir la disponibilité ne publie pas de version et n’accorde aucune autorisation de production.",
  "Unpublishing retains published version data, channel bindings and audit history. It is not deletion.":
    "La dépublication conserve les données des versions publiées, les liaisons de canaux et le journal d’audit. Ce n’est pas une suppression.",
  "Studio editing and draft simulations are unaffected. No publication or production permission is created by this action.":
    "L’édition dans Studio et les simulations de brouillons restent inchangées. Cette action ne crée aucune publication ni autorisation de production.",
  "Availability updated. Publications, bindings and production permissions were not changed.":
    "Disponibilité mise à jour. Les publications, les liaisons et les autorisations de production n’ont pas été modifiées.",
  "Availability refreshed. Review the current status before choosing an action.":
    "Disponibilité rechargée. Vérifiez l’état actuel avant de choisir une action.",
  "Availability changed or this action is no longer valid. Reload availability and review the current status. Your working edits are preserved.":
    "La disponibilité a changé ou cette action n’est plus valide. Rechargez la disponibilité et vérifiez l’état actuel. Vos modifications de travail sont conservées.",
  "This app or version is paused. New sessions are temporarily unavailable.":
    "Cette application ou version est suspendue. Les nouvelles sessions sont temporairement indisponibles.",
  "This app or version is unpublished. Channel access is unavailable.":
    "Cette application ou version est dépubliée. L’accès aux canaux est indisponible.",
  "Availability changed. Reload before continuing.":
    "La disponibilité a changé. Rechargez avant de continuer.",
  "Availability is already in the selected state.":
    "La disponibilité est déjà dans l’état sélectionné.",
  "Publish a version before managing availability.":
    "Publiez une version avant de gérer la disponibilité.",
  "Choose an availability action and enter a reason of at most 2,000 characters without credentials.":
    "Choisissez une action de disponibilité et saisissez un motif de 2 000 caractères maximum, sans identifiants secrets.",
  General: "Général",
  Variables: "Variables",
  Integrations: "Intégrations",
  "Flow settings sections": "Rubriques des paramètres du parcours",
  "Flow name": "Nom du parcours",
  "Shared navigation": "Navigation partagée",
  "Navigation defaults": "Navigation par défaut",
  "Shared navigation applies to every eligible step unless that step overrides it on the canvas.":
    "La navigation partagée s’applique à chaque étape compatible, sauf si elle est personnalisée sur le canevas.",
  "Search variables": "Rechercher des variables",
  "No matching variables.": "Aucune variable correspondante.",
  "New variable": "Nouvelle variable",
  "API capabilities": "Capacités API",
  "Configure reusable API capabilities here. Set each step's routes and mappings on the canvas.":
    "Configurez ici les capacités API réutilisables. Définissez les routes et les correspondances de chaque étape sur le canevas.",
  "Capability configuration": "Configuration des capacités",
  "Capability references": "Références des capacités",
  "No API capabilities are configured for this flow.":
    "Aucune capacité API n’est configurée pour ce parcours.",
  "Check the shared flow configuration before applying.":
    "Vérifiez la configuration partagée du parcours avant de l’appliquer.",
  "Zoom level": "Niveau de zoom",
  "Canvas history": "Historique du canevas",
  "Flow settings": "Paramètres du parcours",
  "Close flow settings": "Fermer les paramètres du parcours",
  "More canvas tools": "Autres outils du canevas",
  "Selection actions": "Actions de sélection",
  "Arrange steps": "Organiser les étapes",
  "Canvas display": "Affichage du canevas",
  "Connect to {0}": "Connecter vers {0}",
  "Connect {0}": "Connecter {0}",
  "Edit step": "Modifier l’étape",
  copy: "copie",
  "Canvas editing tools": "Outils de conception",
  "Canvas workspace controls": "Commandes de l’espace de travail",
  "Add step": "Ajouter une étape",
  Continue: "Continuer",
  "The canvas change could not be applied.":
    "La modification du canevas n’a pas pu être appliquée.",
  "Collect an answer": "Recueillir une réponse",
  "API action": "Action API",
  "End session": "Terminer la session",
  "Drag to select. Hold Shift for multiple steps.":
    "Glissez pour sélectionner. Maintenez Maj pour sélectionner plusieurs étapes.",
  "Select tool": "Outil de sélection",
  "Drag to pan. Hold Space to pan temporarily.":
    "Glissez pour déplacer la vue. Maintenez Espace pour déplacer temporairement la vue.",
  "Hand tool": "Outil de déplacement",
  "Edit selected step": "Modifier l’étape sélectionnée",
  "Duplicate · Ctrl/Cmd+D": "Dupliquer · Ctrl/Cmd+D",
  "Duplicate selection": "Dupliquer la sélection",
  "Delete selection": "Supprimer la sélection",
  "Align left": "Aligner à gauche",
  "Align top": "Aligner en haut",
  "Distribute horizontally": "Répartir horizontalement",
  "Search steps": "Rechercher des étapes",
  "Snap to grid": "Aligner sur la grille",
  "Toggle minimap": "Afficher ou masquer la mini-carte",
  "Fullscreen canvas": "Canevas en plein écran",
  "Exit fullscreen": "Quitter le plein écran",
  "Fullscreen is unavailable in this browser.":
    "Le plein écran n’est pas disponible dans ce navigateur.",
  "Keyboard shortcuts": "Raccourcis clavier",
  "Reconnect the destination end of this route.":
    "Reconnectez l’extrémité de destination de ce parcours.",
  "Zoom to 100 percent": "Zoom à 100 pour cent",
  "Close step palette": "Fermer la palette d’étapes",
  "Configure an API capability before adding an API step.":
    "Configurez une capacité API avant d’ajouter une étape API.",
  "Canvas context actions": "Actions contextuelles du canevas",
  "Copy selection": "Copier la sélection",
  "Paste selection": "Coller la sélection",
  "No matching steps.": "Aucune étape correspondante.",
  "Delete selected steps": "Supprimer les étapes sélectionnées",
  "Remove {0} step(s) from this working canvas? You can undo this change.":
    "Supprimer {0} étape(s) de ce canevas de travail ? Vous pourrez annuler cette modification.",
  "Delete steps": "Supprimer les étapes",
  "Shortcuts apply while the canvas is focused, never while typing in a field.":
    "Les raccourcis s’appliquent lorsque le canevas a le focus, jamais pendant la saisie dans un champ.",
  "Pan canvas": "Déplacer la vue",
  "Undo canvas change": "Annuler la modification du canevas",
  "Redo canvas change": "Rétablir la modification du canevas",
  "Undo · Ctrl/Cmd+Z": "Annuler · Ctrl/Cmd+Z",
  "Redo · Ctrl/Cmd+Shift+Z": "Rétablir · Ctrl/Cmd+Maj+Z",
  "Select all steps": "Sélectionner toutes les étapes",
  Close: "Fermer",
  "Close step editor": "Fermer l’éditeur d’étape",
  "Choice {0}": "Choix {0}",
  "Choice key": "Touche du choix",
  "Choice label": "Libellé du choix",
  "Not connected": "Non connecté",
  "Remove choice": "Supprimer le choix",
  "New choice": "Nouveau choix",
  "Add choice": "Ajouter un choix",
  "Save answer to variable": "Enregistrer la réponse dans la variable",
  Equals: "Est égal à",
  "Remove condition {0}": "Supprimer la condition {0}",
  "Remove condition": "Supprimer la condition",
  "Add condition": "Ajouter une condition",
  "API capability": "Capacité API",
  "Advanced step configuration": "Configuration avancée de l’étape",
  "Step configuration": "Configuration de l’étape",
  "Set as entry step": "Définir comme étape d’entrée",
  "Apply step": "Appliquer l’étape",
  "Design on canvas": "Concevoir sur le canevas",
  "Hide inspector": "Masquer l’inspecteur",
  "Show inspector": "Afficher l’inspecteur",
  "Check this step's choices, variables and routes before applying.":
    "Vérifiez les choix, les variables et les parcours de cette étape avant de l’appliquer.",
  "Choose an existing step.": "Choisissez une étape existante.",
  "Choose an existing connection point.":
    "Choisissez un point de connexion existant.",
  "Redirect this required route instead of removing it.":
    "Redirigez ce parcours obligatoire au lieu de le supprimer.",
  "The entry and shared Goodbye steps cannot be deleted.":
    "L’étape d’entrée et l’étape de fin partagée ne peuvent pas être supprimées.",
  "Redirect incoming routes before deleting this step.":
    "Redirigez les parcours entrants avant de supprimer cette étape.",
  "Connect every step to the entry and provide a route to an end step before saving or running this flow.":
    "Reliez chaque étape à l’entrée et prévoyez un parcours vers une étape de fin avant d’enregistrer ou d’exécuter ce processus.",
  "Previous screen": "Écran précédent",
  "Main menu": "Menu principal",
  Goodbye: "Quitter",
  Notifications: "Notifications",
  "99 · Goodbye": "99 · Quitter",
  "Goodbye screen": "Écran de fin",
  "No goodbye screen configured": "Aucun écran de fin configuré",
  "Navigation for this step": "Navigation de cette étape",
  "Use shared navigation settings": "Utiliser la navigation partagée",
  "Copy from shared variable": "Copier depuis une variable partagée",
  "Copy variable on selection": "Copier la variable à la sélection",
  Apply: "Appliquer",
  Remove: "Supprimer",
  Value: "Valeur",
  Variable: "Variable",
  "API-selected next step": "Étape suivante choisie par l’API",
  "Routing output": "Sortie de routage",
  "Use the normal success path": "Utiliser le parcours de réussite normal",
  "Next step for {0}": "Étape suivante pour {0}",
  "Apply routing": "Appliquer le routage",
  "API response: {0}": "Réponse API : {0}",
  "The API returns a declared route value. Only the configured steps can be selected; invalid or uncertain results never choose an arbitrary step.":
    "L’API renvoie une valeur de routage déclarée. Seules les étapes configurées sont autorisées ; les résultats invalides ou incertains ne choisissent jamais une étape arbitraire.",
  "Declare a required string enum output on the API capability to configure its routes.":
    "Déclarez une sortie texte obligatoire avec des valeurs autorisées sur la capacité API pour configurer ses parcours.",
  Simulator: "Simulateur",
  "Close simulator": "Fermer le simulateur",
  "Activate shared variables": "Activer les variables partagées",
  "Use shared-variable menus": "Utiliser les menus à variables partagées",
  "Update this unchanged imported template to reuse menus with shared variables. Existing saved drafts and published versions are not changed.":
    "Met à jour ce modèle importé non modifié pour réutiliser les menus avec des variables partagées. Les brouillons enregistrés et les versions publiées restent inchangés.",
  "0 · Return to the previous screen": "0 · Retour à l’écran précédent",
  "00 · Return to the main menu": "00 · Retour au menu principal",
  "Use {variable} in messages and choice labels. Defaults belong to each conversation; choices can update any shared variable. Applying changes edits this draft only.":
    "Utilisez {variable} dans les messages et les libellés. Les valeurs sont propres à chaque conversation ; les choix peuvent modifier toute variable partagée. Seul ce brouillon est modifié.",
  "Variable name": "Nom de la variable",
  "Variable type": "Type de variable",
  "Initial value": "Valeur initiale",
  "Default value for {0}": "Valeur par défaut de {0}",
  "Apply variable {0}": "Appliquer la variable {0}",
  "Choice variables": "Variables des choix",
  "Check variable names, types and bounds. Referenced variables cannot be removed.":
    "Vérifiez les noms, types et limites des variables. Une variable utilisée ne peut pas être supprimée.",
  "Set variables on selection": "Définir des variables à la sélection",
  "Remove assignment {0}": "Supprimer l’affectation {0}",
  "Set variable": "Définir la variable",
  "Add a shared variable first": "Ajoutez d’abord une variable partagée",
  "Value does not match the variable type or bounds.":
    "La valeur ne respecte pas le type ou les limites de la variable.",
  Phone: "Téléphone",
  "Local preview": "Aperçu local",
  "Preview keypad": "Clavier d’aperçu",
  Call: "Appeler",
  "Cancel preview": "Annuler l’aperçu",
  "Connecting preview...": "Connexion de l’aperçu...",
  "Call opens this draft. No carrier number is dialled.":
    "L’appel ouvre ce brouillon. Aucun numéro d’opérateur n’est composé.",
  "Computer local time": "Heure locale de l’ordinateur",
  "Type a reply": "Saisissez une réponse",
  Send: "Envoyer",
  "Draft previews do not require production approval. Only configured mock results are used.":
    "Les aperçus de brouillon ne nécessitent pas d’autorisation de production. Seuls les résultats simulés configurés sont utilisés.",
  "Connection paused. Existing visitors are blocked.":
    "Connexion suspendue. Les visiteurs en cours sont bloqués.",
  "Production supports member Web Chat and separately configured anonymous website chat without external capabilities. Carrier, WhatsApp, external connectors and paid credits are not enabled.":
    "La production prend en charge le Web Chat des membres et les discussions anonymes de site Web configurées séparément, sans capacités externes. Les opérateurs télécoms, WhatsApp, les connecteurs externes et les crédits payants ne sont pas activés.",
  "Legacy Production activation": "Activation de production historique",
  "This legacy release form remains available for Web Chat and other legacy-supported channels. Scoped Meta grants are separate and are not changed here.":
    "Ce formulaire de mise en production historique reste disponible pour Web Chat et les autres canaux pris en charge par le mode historique. Les autorisations Meta ciblées sont distinctes et ne sont pas modifiées ici.",
  "Activating replaces only the workspace's legacy publication grants, not its scoped Meta grants.":
    "L’activation remplace uniquement les autorisations de publication historiques de l’espace de travail, et non ses autorisations Meta ciblées.",
  "Suspend legacy Production? Scoped Meta grants and independent workspace suspension remain separate.":
    "Suspendre la production historique ? Les autorisations Meta ciblées et la suspension indépendante de l’espace de travail restent distinctes.",
  "This publication serves anonymous website visitors. Review its public content and privacy notice before activation.":
    "Cette publication accueille des visiteurs anonymes. Examinez son contenu public et sa politique de confidentialité avant l’activation.",
  "MEET YOUR CUSTOMERS WHERE THEY ARE": "RENCONTREZ VOS CLIENTS LÀ OÙ ILS SONT",
  "Website chat": "Discussion sur votre site Web",
  "Website connection": "Connexion de site Web",
  "New website connection": "Nouvelle connexion de site Web",
  "Live for approved websites": "En ligne pour les sites autorisés",
  "Awaiting production approval": "En attente d’autorisation de production",
  Paused: "En pause",
  "Embed your published flow on your company website. Visitors do not need a Servinexa account.":
    "Intégrez votre parcours publié sur le site de votre entreprise. Les visiteurs n’ont pas besoin d’un compte Servinexa.",
  "Only listed HTTPS origins are allowed. Sessions expire after 30 minutes, with encrypted storage and bounded traffic.":
    "Seules les origines HTTPS indiquées sont autorisées. Les sessions expirent après 30 minutes, avec stockage chiffré et trafic limité.",
  "Chat title": "Titre de la discussion",
  "Published flow": "Parcours publié",
  "Allowed website origins": "Origines Web autorisées",
  "One exact origin per line, including https:// and any port. No paths or wildcards.":
    "Une origine exacte par ligne, avec https:// et le port éventuel. Aucun chemin ni caractère générique.",
  "Company privacy notice URL": "URL de la politique de confidentialité",
  "The privacy notice must be hosted on one of the allowed website origins.":
    "La politique de confidentialité doit être hébergée sur une des origines Web autorisées.",
  "Accept website visitors after approval":
    "Accueillir les visiteurs après autorisation",
  "Changing or pausing this connection invalidates its current approval and existing visitor sessions.":
    "Modifier ou suspendre cette connexion invalide son autorisation et les sessions des visiteurs en cours.",
  "Save website connection": "Enregistrer la connexion Web",
  "Saving a connection never grants production access. A platform operator must independently approve its exact origins and publication.":
    "Enregistrer une connexion n’autorise jamais l’accès à la production. Un opérateur de la plateforme doit approuver indépendamment ses origines exactes et sa publication.",
  "Only workspace administrators can change website connections.":
    "Seuls les administrateurs de l’espace client peuvent modifier les connexions Web.",
  "Connection saved. A platform operator must independently approve this exact website publication before visitors can chat.":
    "Connexion enregistrée. Un opérateur de la plateforme doit approuver indépendamment cette publication Web exacte avant l’accueil des visiteurs.",
  "Website connection settings are unavailable.":
    "Les paramètres de connexion Web sont indisponibles.",
  "Add to your website": "Ajouter à votre site Web",
  'Place this script before the closing body tag. Use data-language="fr" for French. Your website policy must allow this script and connections to the Servinexa host.':
    'Placez ce script avant la balise de fermeture body. Utilisez data-language="fr" pour le français. Votre politique Web doit autoriser ce script et les connexions à l’hôte Servinexa.',
  "Website embed code": "Code d’intégration Web",
  "Copy embed code": "Copier le code d’intégration",
  "Embed code copied.": "Code d’intégration copié.",
  "Select and copy the embed code manually.":
    "Sélectionnez et copiez le code d’intégration manuellement.",
  "Enter an exact public HTTPS website origin without paths or wildcards.":
    "Saisissez une origine HTTPS publique exacte, sans chemin ni caractère générique.",
  "Check the chat title, allowed websites and company privacy notice URL.":
    "Vérifiez le titre, les sites autorisés et l’URL de confidentialité de l’entreprise.",
  "The website connection changed. Reload before continuing.":
    "La connexion Web a changé. Rechargez avant de continuer.",
  "Anonymous website chat is not configured by the platform operator.":
    "La discussion Web anonyme n’est pas configurée par l’opérateur de la plateforme.",
  "This website is not allowed to use the chat.":
    "Ce site Web n’est pas autorisé à utiliser la discussion.",
  "This website connection is paused.": "Cette connexion Web est en pause.",
  "The website chat is busy. Please try again shortly.":
    "La discussion Web est occupée. Réessayez dans quelques instants.",
  "Loading...": "Chargement...",
  "Checking your session...": "Vérification de votre session...",
  "Your session could not be restored.":
    "Votre session n’a pas pu être rétablie.",
  Reason: "Motif",
  None: "Aucune",
  "Version {0}": "Version {0}",
  "Production activation": "Activation en production",
  "Production supports authenticated Web Chat without external capabilities. Telco, Meta, external connectors and paid credits are not enabled.":
    "La production prend en charge le Web Chat authentifié sans capacités externes. Les canaux télécoms, Meta, les connecteurs externes et les crédits payants ne sont pas activés.",
  "Production status unavailable.": "Statut de production indisponible.",
  "Production composition is not configured. Activation is unavailable.":
    "La configuration de production n’est pas définie. L’activation est indisponible.",
  "Production status": "Statut de production",
  "Production active": "Production active",
  "Production inactive": "Production inactive",
  "Production suspended": "Production suspendue",
  "Production blocked": "Production bloquée",
  "Activation prerequisites": "Conditions préalables à l’activation",
  "Activation expiry": "Expiration de l’activation",
  "Published production Web Chat": "Publication Web Chat de production",
  "No eligible production publication":
    "Aucune publication de production admissible",
  "External verification reference": "Référence de vérification externe",
  "Reference the reviewed original evidence. This portal does not verify uploaded document bytes.":
    "Indiquez la référence des justificatifs originaux examinés. Ce portail ne vérifie pas le contenu des documents téléversés.",
  "Granted publications": "Publications autorisées",
  "Activating replaces the tenant's existing publication grants.":
    "L’activation remplace les autorisations de publication existantes de l’organisation.",
  "Activate selected publication": "Activer la publication sélectionnée",
  "Suspend production": "Suspendre la production",
  "Confirm production activation for this publication? You attest that the original evidence was verified outside this portal.":
    "Confirmer l’activation de cette publication en production ? Vous attestez avoir vérifié les justificatifs originaux en dehors de ce portail.",
  "Suspend production? New and existing conversations will be blocked.":
    "Suspendre la production ? Les conversations nouvelles et existantes seront bloquées.",
  "Confirm {0} for this customer? Verification does not activate production; changing verification invalidates existing production approval.":
    "Confirmer {0} pour ce client ? La vérification n’active pas la production ; sa modification invalide l’autorisation de production existante.",
  "Decision recorded. Production activation is managed separately.":
    "Décision enregistrée. L’activation en production est gérée séparément.",
  "Membership can be recorded after verification approval. No email or customer credential is issued; production requires separate activation.":
    "Les membres peuvent être enregistrés après validation. Aucun courriel ni identifiant client n’est émis ; la production nécessite une activation distincte.",
  "This portal reviews customer verification, manages tenant members and controls scoped production activation when configured. Paid credit operations remain unavailable.":
    "Ce portail examine les vérifications, gère les membres et contrôle l’activation de production à périmètre limité lorsqu’elle est configurée. Les opérations de crédits payants restent indisponibles.",
  "Production Web Chat": "Web Chat de production",
  "Production Web Chat requires separate operator approval of this exact publication. External capabilities are unsupported.":
    "Le Web Chat de production nécessite une autorisation opérateur distincte pour cette publication exacte. Les capacités externes ne sont pas prises en charge.",
  "Production access is active for approved publications.":
    "L’accès à la production est actif pour les publications autorisées.",
  "Production access is not active.":
    "L’accès à la production n’est pas actif.",
  "Publish a version first": "Publiez d’abord une version",
  "Bind production Web Chat": "Associer le Web Chat de production",
  "Production access is inactive, expired, suspended or no longer approved.":
    "L’accès à la production est inactif, expiré, suspendu ou n’est plus autorisé.",
  "Complete verification, valid evidence and a Google-bound administrator before activation.":
    "Avant l’activation, terminez la vérification, fournissez des justificatifs valides et associez un administrateur à Google.",
  "Choose an eligible production Web Chat publication without external capabilities.":
    "Choisissez une publication Web Chat de production admissible sans capacités externes.",
  "This channel is not supported by the production composition.":
    "Ce canal n’est pas pris en charge par la configuration de production.",
  "Production approval changed. Reload before continuing.":
    "L’autorisation de production a changé. Rechargez avant de continuer.",
  "Check the verification reference, publication and expiry. Activation cannot exceed 30 days or evidence validity.":
    "Vérifiez la référence, la publication et l’expiration. L’activation ne peut dépasser 30 jours ni la validité des justificatifs.",
  "Author simulation is available only in the separate sandbox composition.":
    "La simulation auteur est disponible uniquement dans la configuration de test distincte.",
  "Current business verification is required.":
    "Une vérification professionnelle à jour est requise.",
  "Complete the business profile.": "Complétez le profil professionnel.",
  "Current required verification documents are missing or expired.":
    "Les justificatifs requis sont absents ou expirés.",
  "A Google-bound tenant administrator is required.":
    "Un administrateur de l’organisation associé à Google est requis.",
  "Production approval has expired.": "L’autorisation de production a expiré.",
  "Verification changed after production approval.":
    "La vérification a changé après l’autorisation de production.",
  "An approved publication or binding changed.":
    "Une publication ou association autorisée a changé.",
  "Sign in with Google": "Se connecter avec Google",
  "Use your invited Google account. Your tenant membership determines your permissions.":
    "Utilisez votre compte Google invité. Votre appartenance à une organisation détermine vos autorisations.",
  "Your session expired. Sign in again.":
    "Votre session a expiré. Reconnectez-vous.",
  "Sign out could not be confirmed. Retry before closing this page.":
    "La déconnexion n’a pas pu être confirmée. Réessayez avant de fermer cette page.",
  "Onboarding record unavailable": "Dossier d’inscription indisponible",
  "Business profile metadata is unavailable.":
    "Les métadonnées du profil professionnel sont indisponibles.",
  "Local USSD usage and publication belong to this app. Production remains disabled.":
    "L’utilisation USSD locale et la publication appartiennent à cette application. La production reste désactivée.",
  "Creates an immutable local publication. Channel bindings and production remain unchanged. Requires base version ":
    "Crée une publication locale immuable. Les associations de canaux et la production restent inchangées. Nécessite la version de base ",
  "Choose an experience template": "Choisir un modèle d’expérience",
  "Production remains disabled. Bind a local test code after publication.":
    "La production reste désactivée. Associez un code de test local après publication.",
  "Not bound": "Non associé",
  "Production remains disabled.": "La production reste désactivée.",
  "Production Web Chat requires business verification and separate Admin approval. USSD is not enabled.":
    "Le Web Chat en production nécessite la vérification de l’entreprise et une autorisation Admin distincte. L’USSD n’est pas activé.",
  "Only explicitly approved Web Chat publications can run in production.":
    "Seules les publications Web Chat explicitement autorisées peuvent s’exécuter en production.",
  "Supported production channel": "Canal de production pris en charge",
  "Web Chat only": "Web Chat uniquement",
  "Creates an immutable publication. Channel bindings and production remain unchanged. Requires base version ":
    "Crée une publication immuable. Les associations de canaux et la production restent inchangées. Nécessite la version de base ",
  "Production activation is disabled in this backend.":
    "L’activation en production est désactivée dans ce backend.",
  "Canonical Runtime · Mock execution only. No provider request is sent.":
    "Runtime canonique · Exécution simulée uniquement. Aucune requête fournisseur n’est envoyée.",
  "Canonical experience JSON": "JSON de l’expérience canonique",
  "Capabilities JSON": "JSON des capacités",
  "USSD sessions": "Sessions USSD",
  "Local USSD requests": "Requêtes USSD locales",
  "USSD is not configured": "L’USSD n’est pas configuré",
  "This feature isn’t available on this installation yet.":
    "Cette fonction n’est pas encore disponible sur cette installation.",
  "Operator sign-in is unavailable. Configure a canonical identity provider before continuing.":
    "La connexion opérateur est indisponible. Configurez un fournisseur d’identité canonique avant de continuer.",
  "This portal reviews customer verification and manages tenant members. Production activation and paid credit operations remain unavailable.":
    "Ce portail examine la vérification des clients et gère les membres. L’activation en production et les opérations de crédits payants restent indisponibles.",
  ". Membership was recorded. Invitation delivery and customer credential issuance are unavailable; production access remains blocked.":
    ". L’adhésion a été enregistrée. L’envoi des invitations et la délivrance d’identifiants clients sont indisponibles ; l’accès en production reste bloqué.",
  "Only the tenant name is created here. The customer must complete and submit their own business profile. No invitation or customer credential is issued.":
    "Seul le nom de l’espace est créé ici. Le client doit compléter et soumettre son profil professionnel. Aucune invitation ni aucun identifiant client n’est délivré.",
  "Tenant created. Customer profile submission is required; production remains blocked.":
    "Espace créé. La soumission du profil client est requise ; la production reste bloquée.",
  "Create tenant": "Créer un espace",
  "Verification history is not exposed by the canonical operator API. Decisions are audited by the backend.":
    "L’historique de vérification n’est pas exposé par l’API opérateur canonique. Les décisions sont auditées par le backend.",
  "Only document metadata is available. Production document upload and download are unavailable in the canonical API.":
    "Seules les métadonnées des documents sont disponibles. L’envoi et le téléchargement de documents de production sont indisponibles dans l’API canonique.",
  "Confirm {0} for this customer? This records a verification decision only; production remains blocked.":
    "Confirmer {0} pour ce client ? Seule une décision de vérification est enregistrée ; la production reste bloquée.",
  "Decision recorded. Production remains blocked.":
    "Décision enregistrée. La production reste bloquée.",
  "Customer members": "Membres du client",
  "No customer members recorded.": "Aucun membre client enregistré.",
  "Changing or removing customer member roles is unavailable to canonical operators.":
    "La modification ou la suppression des rôles des membres clients est indisponible pour les opérateurs canoniques.",
  "Membership can be recorded after verification approval. No email or customer credential is issued; production remains blocked.":
    "L’adhésion peut être enregistrée après approbation de la vérification. Aucun courriel ni identifiant client n’est délivré ; la production reste bloquée.",
  "Membership recording requires current verification approval.":
    "L’enregistrement d’une adhésion nécessite une approbation de vérification à jour.",
  "Paid credit grants, balances, ledgers and reconciliation are unavailable in the canonical API. No credit data is displayed or changed.":
    "Les attributions de crédits payants, soldes, registres et rapprochements sont indisponibles dans l’API canonique. Aucune donnée de crédit n’est affichée ni modifiée.",
  "This operation is unavailable in the canonical operator API.":
    "Cette opération est indisponible dans l’API opérateur canonique.",
  "The canonical operator API is unavailable.":
    "L’API opérateur canonique est indisponible.",
  "Invalid canonical production gate.":
    "Contrôle de production canonique invalide.",
  "Only the tenant name can be created by an operator.":
    "Seul le nom de l’espace peut être créé par un opérateur.",
  "Business portal": "Portail entreprise",
  "Servinexa business portal": "Portail entreprise Servinexa",
  "Business applications": "Applications métier",
  "Open in Studio": "Ouvrir dans le Studio",
  "Servinexa administration": "Administration Servinexa",
  "Servinexa service workflows. Simulation mode; no real provider calls.":
    "Parcours de services Servinexa. Mode simulation ; aucun appel à un fournisseur réel.",
  "The selected application is unavailable in this tenant.":
    "L’application sélectionnée n’est pas disponible dans cet espace.",
  Channels: "Canaux",
  "EXPERIENCE PLATFORM": "PLATEFORME D’EXPÉRIENCES",
  "Omnichannel · local only": "Omnicanal · local uniquement",
  "Web Chat uses the same immutable experience and trusted mock execution. No provider is activated.":
    "La discussion Web utilise la même expérience immuable et l’exécution simulée de confiance. Aucun fournisseur n’est activé.",
  "Web Chat published version": "Version publiée de discussion Web",
  "Bind local Web Chat": "Associer la discussion Web locale",
  "Servinexa Studio": "Studio Servinexa",
  "This local USSD code is already bound. Choose another code.":
    "Ce code USSD local est déjà associé. Choisissez un autre code.",
  "Canonical USSD · local only": "USSD canonique · local uniquement",
  "Bind an immutable publication and simulate a carrier session. No telecom or provider is activated.":
    "Associez une publication immuable et simulez une session opérateur. Aucun opérateur télécom ni fournisseur n’est activé.",
  "USSD published version": "Version publiée USSD",
  "Publish a local version first": "Publiez d’abord une version locale",
  "Local USSD code": "Code USSD local",
  "Bind local USSD": "Associer l’USSD local",
  "Local binding ready": "Association locale prête",
  "Start USSD session": "Démarrer une session USSD",
  "USSD interaction": "Interaction USSD",
  "Session closed": "Session fermée",
  "Session open": "Session ouverte",
  "Replay last USSD request": "Rejouer la dernière requête USSD",
  "Local USSD usage": "Usage USSD local",
  "Local requests: {0}. Sessions: {1}. Billing is disabled.":
    "Requêtes locales : {0}. Sessions : {1}. La facturation est désactivée.",
  "USSD execution result": "Résultat d’exécution USSD",
  "Choose a valid local code and published version.":
    "Choisissez un code local et une version publiée valides.",
  "The USSD request is invalid, closed, expired or out of sequence.":
    "La requête USSD est invalide, fermée, expirée ou hors séquence.",
  "The local API is unavailable.": "L’API locale est indisponible.",
  "The canonical experience is valid.": "L’expérience canonique est valide.",
  "Draft saved. Nothing was published.":
    "Le brouillon est enregistré. Rien n’a été publié.",
  "Mock capabilities configured. No external call was made.":
    "Capacités simulées configurées. Aucun appel externe.",
  "Immutable local version published. Production remains disabled.":
    "Version locale immuable publiée. La production reste désactivée.",
  "A tenant identity is required.": "Une identité client est requise.",
  "Operator permission is required.": "Une permission opérateur est requise.",
  "The canonical contract is invalid.": "Le contrat canonique est invalide.",
  "The request is invalid.": "La requête est invalide.",
  "The capabilities are invalid.": "Les capacités sont invalides.",
  "The mock output is invalid.": "Le résultat simulé est invalide.",
  "The control plane is unavailable.":
    "Le service de configuration est indisponible.",
  "Sign-in is required.": "La connexion est requise.",
  "Configure a mock matching the exact capability contract.":
    "Configurez une simulation correspondant exactement au contrat de capacité.",
  "The version changed. Reload before continuing.":
    "La version a changé. Rechargez avant de continuer.",
  "The draft changed. Reload before continuing.":
    "Le brouillon a changé. Rechargez avant de continuer.",
  "Credentials are forbidden in experience documents.":
    "Les identifiants secrets sont interdits dans les documents.",
  "HTTP provider execution is disabled.":
    "L’exécution HTTP fournisseur est désactivée.",
  "The HTTP configuration is unsafe or invalid.":
    "La configuration HTTP est dangereuse ou invalide.",
  "Load more applications": "Afficher plus d’applications",
  "Load more drafts": "Afficher plus de brouillons",
  "Load more versions": "Afficher plus de versions",
  "Load more tenants": "Afficher plus d’espaces clients",
  "Open canonical Servinexa Studio": "Ouvrir le Studio Servinexa canonique",
  "Channel-independent experiences. Local mock execution only.":
    "Expériences indépendantes du canal. Exécution simulée locale uniquement.",
  "Legacy workspace": "Espace historique",
  "Legacy operator workspace": "Espace opérateur historique",
  "Connect to local Studio": "Se connecter au Studio local",
  "Production identity and providers are disabled.":
    "L’identité et les fournisseurs de production sont désactivés.",
  "Development token": "Jeton de développement",
  "Start the owned local Studio fixture to enable development sign-in.":
    "Démarrez la démonstration locale isolée pour activer la connexion de développement.",
  "Local sandbox": "Bac à sable local",
  "Business application": "Application métier",
  "Select an application": "Sélectionner une application",
  "Application name": "Nom de l’application",
  "Create application": "Créer une application",
  "Experience template": "Modèle d’expérience",
  "Validate experience": "Valider l’expérience",
  "Publish local version": "Publier une version locale",
  "Experience authoring": "Conception d’expérience",
  "Experience name": "Nom de l’expérience",
  "Selected step": "Étape sélectionnée",
  "Item selected": "Élément sélectionné",
  "Empty list": "Liste vide",
  "Step name": "Nom de l’étape",
  "Step message": "Message de l’étape",
  "Next step": "Étape suivante",
  "Add end step": "Ajouter une étape finale",
  "Canonical definition JSON": "Définition JSON canonique",
  "Lossless experience JSON": "JSON d’expérience sans perte",
  "Mock capabilities": "Capacités simulées",
  "Synthetic output only. No provider request is sent.":
    "Résultat synthétique uniquement. Aucune requête fournisseur n’est envoyée.",
  "Mock responses by capability": "Réponses simulées par capacité",
  "Configure mock capabilities": "Configurer les capacités simulées",
  "Mock capability": "Capacité simulée",
  "Start simulation": "Démarrer la simulation",
  "Workflow simulation": "Simulation du parcours",
  "Simulation input": "Entrée de simulation",
  "Continue simulation": "Continuer la simulation",
  "Review these inputs before confirming the mock write.":
    "Vérifiez ces entrées avant de confirmer l’écriture simulée.",
  "Confirm mock operation": "Confirmer l’opération simulée",
  "Execute mock operation": "Exécuter l’opération simulée",
  "Execution result": "Résultat d’exécution",
  "Start a simulation to see interactions.":
    "Démarrez une simulation pour afficher les interactions.",
  "Drafts and local versions": "Brouillons et versions locales",
  "Local version {0}": "Version locale {0}",
  "Revision {0}": "Révision {0}",
  "Publish an immutable local version?":
    "Publier une version locale immuable ?",
  "This does not activate channels, providers or production access.":
    "Cela n’active aucun canal, fournisseur ou accès de production.",
  "Confirm local publication": "Confirmer la publication locale",
  "Discard unsaved experience changes?":
    "Abandonner les modifications non enregistrées ?",
  "Local platform administration": "Administration locale de la plateforme",
  "Tenant directory": "Annuaire des espaces clients",
  "Tenant name": "Nom de l’espace client",
  "Create local tenant": "Créer un espace client local",
  "Experience canvas": "Canevas de l’expérience",
  "Entry step": "Étape d’entrée",
  "Step {0}": "Étape {0}",
  Collected: "Saisie terminée",
  "Condition {0}": "Condition {0}",
  Otherwise: "Sinon",
  Success: "Succès",
  Failure: "Échec",
  collect: "Saisie",
  decision: "Décision",
  end: "Fin",
  action: "Action",
  menu: "Menu",
  LOCAL_API_UNAVAILABLE: "L’API locale est indisponible.",
  EXPERIENCE_VALID: "L’expérience canonique est valide.",
  DRAFT_SAVED: "Le brouillon est enregistré. Rien n’a été publié.",
  MOCK_CONFIGURED:
    "Les capacités simulées sont configurées. Aucun appel externe.",
  LOCAL_VERSION_PUBLISHED:
    "Version locale immuable publiée. La production reste désactivée.",
  TENANT_IDENTITY_REQUIRED: "Une identité client est requise.",
  OPERATOR_REQUIRED: "Une permission opérateur est requise.",
  INVALID_CONTRACT: "Le contrat canonique est invalide.",
  INVALID_CAPABILITIES: "Les capacités sont invalides.",
  INVALID_MOCK_OUTPUT: "Le résultat simulé est invalide.",
  CONTROL_PLANE_UNAVAILABLE: "Le service de configuration est indisponible.",
  AUTH_REQUIRED: "La connexion est requise.",
  FORBIDDEN: "Votre rôle ne permet pas cette action.",
  CONFIGURE_EXACT_MOCK_CAPABILITY:
    "Configurez une simulation correspondant exactement au contrat de capacité.",
  VERSION_CONFLICT: "La version a changé. Rechargez avant de continuer.",
  DRAFT_CONFLICT: "Le brouillon a changé. Rechargez avant de continuer.",
  SECRET_PAYLOAD: "Les identifiants secrets sont interdits dans les documents.",
  ENTRY: "ENTRÉE",
  TERMINAL: "TERMINAL",
  MENU: "MENU",
  "Press Enter to select a menu. Arrow keys move the preview node.":
    "Appuyez sur Entrée pour sélectionner un menu. Les flèches déplacent le nœud de l’aperçu.",
  "Press Enter to select a menu.":
    "Appuyez sur Entrée pour sélectionner un menu.",
  "Press Enter to select a route.":
    "Appuyez sur Entrée pour sélectionner une route.",
  "Moved {0}. Position: {1}, {2}.": "Déplacé vers {0}. Position : {1}, {2}.",
  "Canvas controls": "Commandes du canevas",
  "Toggle canvas interaction": "Activer ou désactiver l’interaction du canevas",
  "Menu overview": "Vue d’ensemble du menu",
  "Connection point": "Point de connexion",
  "Representative authorization": "Autorisation du représentant",
  "Your path to production": "Votre parcours vers la production",
  "Operator review": "Examen par l’opérateur",
  "approval required before production activation":
    "autorisation requise avant l’activation en production",
  "Tell us about your business and its representative.":
    "Présentez votre entreprise et son représentant.",
  "Upload registration and authorization evidence securely.":
    "Transmettez vos justificatifs d’immatriculation et d’autorisation en toute sécurité.",
  "An operator verifies your evidence before production approval.":
    "Un opérateur vérifie vos justificatifs avant l’autorisation de production.",
  "Private document storage is not enabled. Contact the platform operator.":
    "Le stockage privé des documents n’est pas activé. Contactez l’opérateur de la plateforme.",
  "Choose a valid PDF, PNG or JPEG of at most 5 MB with a future expiry.":
    "Choisissez un PDF, PNG ou JPEG valide de 5 Mo maximum, avec une date d’expiration future.",
  "Document storage is full. Remove an obsolete document before uploading another.":
    "Le stockage des documents est plein. Supprimez un document obsolète avant d’en envoyer un autre.",
  "This private document is unavailable.":
    "Ce document privé est indisponible.",
  "The document retention period has ended.":
    "La durée de conservation du document est terminée.",
  "Verification changed. Refresh before continuing.":
    "La vérification a changé. Actualisez avant de continuer.",
  "Verification is under review. Editing is locked until a decision.":
    "La vérification est en cours d’examen. Les modifications sont bloquées jusqu’à une décision.",
  left: "la gauche",
  right: "la droite",
  up: "le haut",
  down: "le bas",
  "Draft saved": "Brouillon enregistré",
  "Draft only": "Brouillon uniquement",
  expired: "expiré",
  unverified: "non vérifié",
  unconfigured: "non configuré",
  uncertain: "utilisation incertaine",
  reserved: "réservé",
  "pending reconciliation": "rapprochement en attente",
  "Invalid JSON. Check braces, quotes and commas.":
    "JSON invalide. Vérifiez les accolades, guillemets et virgules.",
  WORKSPACE: "ESPACE DE TRAVAIL",
  "Live USSD configuration, visual menu design and reviewed AI proposals.":
    "Configuration USSD, conception visuelle des menus et propositions IA vérifiées.",
  "Sort {0} by {1}": "Trier {0} par {1}",
  "Sort by {0}": "Trier par {0}",
  "(required)": "(obligatoire)",
  "(optional)": "(facultatif)",
  required: "obligatoire",
  optional: "facultatif",
  active: "active",
  paused: "en pause",
  draft: "brouillon",
  published: "publié",
  succeeded: "réussie",
  pending: "en attente",
  dead: "arrêtée après échecs",
  failed: "échouée",
  approved: "approuvé",
  submitted: "soumis",
  "under review": "en cours d’examen",
  "needs information": "informations requises",
  rejected: "rejeté",
  suspended: "suspendu",
  blocked: "bloqué",
  allowed: "autorisé",
  connected: "connecté",
  admin: "administrateur",
  editor: "éditeur",
  viewer: "lecteur",
  approve: "approuver",
  reject: "rejeter",
  suspend: "suspendre",
  needs_information: "demander des informations",
  object: "objet",
  array: "tableau",
  Yes: "Oui",
  No: "Non",
  On: "Activé",
  Off: "Désactivé",
  "No action": "Aucune action",
  "No variables": "Aucune variable",
  "Business registration": "Immatriculation de l’entreprise",
  "Representative identity": "Identité du représentant",
  "Proof of address": "Justificatif d’adresse",
  "Business registration certificate":
    "Certificat d’immatriculation de l’entreprise",
  "Authorized representative identity": "Identité du représentant autorisé",
  Default: "Par défaut",
  "Choose actions": "Choisir des actions",
  " · missing": " · manquante",
  "Select one or more actions. Adjust execution order below.":
    "Sélectionnez une ou plusieurs actions. Ajustez leur ordre d’exécution ci-dessous.",
  "Move {0} earlier in {1}": "Avancer {0} dans {1}",
  "Move {0} later in {1}": "Reculer {0} dans {1}",
  "Remove {0} from {1}": "Retirer {0} de {1}",
  "Clear assignments": "Effacer les affectations",
  "(not present)": "(absent)",
  "Your intent, a reviewed proposal.":
    "Votre intention, une proposition à vérifier.",
  "AI works against your current menu. Nothing is applied or published without your decision.":
    "L’IA travaille sur votre menu actuel. Rien n’est appliqué ni publié sans votre décision.",
  "AI responded successfully": "L’IA a répondu correctement",
  "AI configured · availability unverified":
    "IA configurée · disponibilité non vérifiée",
  "AI unavailable · not configured": "IA indisponible · non configurée",
  "AI credits available": "crédits IA disponibles",
  "· Credits are reserved before calls and settled against reported token usage. Uncertain usage remains reserved for operator reconciliation.":
    "· Les crédits sont réservés avant les appels puis ajustés selon l’utilisation déclarée. L’utilisation incertaine reste réservée pour rapprochement par l’opérateur.",
  "OpenAI receives your menu and instructions; no KYC documents or credentials are sent.":
    "OpenAI reçoit votre menu et vos instructions ; aucun document KYC ni identifiant secret n’est envoyé.",
  "The selected provider is private Ollama.":
    "Le fournisseur sélectionné est Ollama privé.",
  "AI unavailable. Configure OpenAI or a running Ollama model on the backend. No simulated AI response is provided.":
    "IA indisponible. Configurez OpenAI ou un modèle Ollama actif sur le serveur. Aucune réponse IA simulée n’est fournie.",
  "Viewer access: explanations are available when AI is configured; generating and applying proposals requires editor or admin access.":
    "Accès lecteur : les explications sont disponibles lorsque l’IA est configurée ; générer et appliquer des propositions nécessite un accès éditeur ou administrateur.",
  "Describe a change": "Décrire une modification",
  "Base v": "Version de base v",
  "Natural-language instructions": "Instructions en langage naturel",
  "Describe exactly how you want to change your existing configuration…":
    "Décrivez précisément la modification souhaitée dans votre configuration…",
  "Validated proposal, never automatic publication":
    "Proposition validée, jamais publiée automatiquement",
  "Generate proposal": "Générer une proposition",
  "Resolve the working menu’s": "Corrigez les",
  "validation issue(s) in Menu Studio first.":
    "problème(s) de validation du menu dans le Studio de menus.",
  "Review proposed changes": "Vérifier les modifications proposées",
  "changed field(s)": "champ(s) modifié(s)",
  "Backend proposal draft:": "Brouillon de proposition du serveur :",
  ". Applying updates only your local working copy.":
    ". L’application ne modifie que votre copie de travail locale.",
  "Your working menu changed after this proposal. Generate a fresh proposal before applying.":
    "Votre menu a changé depuis cette proposition. Générez une nouvelle proposition avant de l’appliquer.",
  "Proposal rejected by local validation.":
    "Proposition rejetée par la validation locale.",
  "No configuration changes proposed.":
    "Aucune modification de configuration proposée.",
  "Proposed field changes": "Modifications de champs proposées",
  BEFORE: "AVANT",
  PROPOSED: "PROPOSITION",
  "Inspect complete proposed JSON":
    "Inspecter le JSON complet de la proposition",
  "Complete proposed menu JSON": "JSON complet du menu proposé",
  "Dismiss proposal": "Fermer la proposition",
  "Apply proposal locally": "Appliquer la proposition localement",
  "Understand your configuration": "Comprendre votre configuration",
  Question: "Question",
  "Ask a question about the current menu…":
    "Posez une question sur le menu actuel…",
  "Explain menu": "Expliquer le menu",
  "A DELIBERATE WORKFLOW": "UN PROCESSUS MAÎTRISÉ",
  "You stay in control.": "Vous gardez le contrôle.",
  Describe: "Décrire",
  "Tell the assistant your intended change using natural language.":
    "Décrivez à l’assistant la modification souhaitée en langage naturel.",
  Compare: "Comparer",
  "Inspect exact before-and-after values and graph validation.":
    "Vérifiez les valeurs exactes avant et après, ainsi que la validation du graphe.",
  "Apply locally": "Appliquer localement",
  "Only your reviewed proposal changes the working copy.":
    "Seule la proposition que vous avez vérifiée modifie la copie de travail.",
  "Save & publish": "Enregistrer et publier",
  "Save a draft. An admin explicitly confirms publication.":
    "Enregistrez un brouillon. Un administrateur confirme explicitement la publication.",
  "All configured menu text stays exactly as received until you explicitly edit or apply a reviewed change.":
    "Tous les textes du menu restent identiques jusqu’à une modification explicite ou l’application d’une proposition vérifiée.",
  "Backend returned an app outside the current customer.":
    "Le serveur a renvoyé une application n’appartenant pas au client actuel.",
  "Create a customer-owned app": "Créer une application du client",
  "Close create app": "Fermer la création d’application",
  "Creates an independent draft for": "Crée un brouillon indépendant pour",
  ". It does not publish, activate, or provision a telco shortcode.":
    ". Cela ne publie rien, n’active rien et n’attribue aucun code opérateur télécom.",
  "App name": "Nom de l’application",
  "Assigned shortcode": "Code court attribué",
  "1–16 digits, globally unique and immutable after creation. Only use a code assigned to your service.":
    "De 1 à 16 chiffres, unique et non modifiable après création. Utilisez uniquement un code attribué à votre service.",
  Description: "Description",
  "Menu source": "Source du menu",
  "Clone one of my apps": "Cloner une de mes applications",
  "Write and approve my starter": "Rédiger et approuver mon menu initial",
  "Clone from my app": "Cloner mon application",
  "Choose your source app": "Choisir l’application source",
  "The backend clones this app’s menu exactly. The source app remains unchanged.":
    "Le serveur clone exactement le menu de cette application. L’application source reste inchangée.",
  "Your exact starter content": "Votre contenu initial exact",
  "A minimal welcome → exit → goodbye graph. All customer-visible text is supplied and approved by you; no observed upstream menu is changed.":
    "Un graphe minimal accueil → sortie → au revoir. Tous les textes destinés aux clients sont fournis et approuvés par vous ; aucun menu existant n’est modifié.",
  "Welcome menu text": "Texte du menu d’accueil",
  "Exit option input": "Saisie de l’option de sortie",
  "Exit option label": "Libellé de l’option de sortie",
  "Goodbye menu text": "Texte du menu d’au revoir",
  "Closing response": "Réponse de clôture",
  "Invalid-choice response": "Réponse à un choix invalide",
  "Exact content review": "Vérification du contenu exact",
  "I approve this exact starter menu for my new app.":
    "J’approuve ce menu initial exact pour ma nouvelle application.",
  Cancel: "Annuler",
  "Create draft app": "Créer l’application en brouillon",
  "CUSTOMER-OWNED USSD APPLICATIONS": "APPLICATIONS USSD DU CLIENT",
  "Sign out": "Déconnexion",
  "My apps": "Mes applications",
  "Your applications, your menus, your workflows. Open an app to design and manage its own USSD experience.":
    "Vos applications, vos menus et vos processus. Ouvrez une application pour concevoir et gérer son expérience USSD.",
  "Refresh apps": "Actualiser les applications",
  "Create app": "Créer une application",
  "Shortcodes identify your apps. Creating or activating an app does not provision a telco code. Use only assigned codes; shortcode ownership cannot be reassigned here.":
    "Les codes courts identifient vos applications. Créer ou activer une application n’attribue pas de code télécom. Utilisez uniquement les codes attribués ; leur propriétaire ne peut pas être changé ici.",
  "Business verification:": "Vérification de l’entreprise :",
  "approval required before production activation or publication":
    "approbation requise avant activation ou publication en production",
  "production access enabled": "accès à la production autorisé",
  "Business verification": "Vérification de l’entreprise",
  "Apps could not load.": "Impossible de charger les applications.",
  " Any visible cards are from the last successful response.":
    " Les cartes visibles proviennent de la dernière réponse réussie.",
  "Loading your apps…": "Chargement de vos applications…",
  "No apps yet": "Aucune application",
  "Create a draft app using your approved content or a menu cloned from one of your own apps.":
    "Créez une application en brouillon à partir de votre contenu approuvé ou du menu d’une de vos applications.",
  "Your customer has no apps yet. An admin can create the first app.":
    "Ce client n’a pas encore d’application. Un administrateur peut créer la première.",
  "Create my first app": "Créer ma première application",
  "My app catalogue": "Catalogue de mes applications",
  "No description supplied.": "Aucune description fournie.",
  Published: "Publié",
  "Accepting new sessions": "Nouvelles sessions autorisées",
  "New sessions disabled": "Nouvelles sessions désactivées",
  "Open workspace for {0}": "Ouvrir l’espace de travail de {0}",
  "Open workspace": "Ouvrir l’espace de travail",
  "Customer:": "Client :",
  "· Only apps belonging to this customer are listed.":
    "· Seules les applications de ce client sont affichées.",
  "{0} created as a draft. Nothing has been activated or published.":
    "{0} créée en brouillon. Rien n’a été activé ni publié.",
  "App {0}. Existing sessions continue; this status controls new real sessions.":
    "Application {0}. Les sessions existantes continuent ; cet état contrôle les nouvelles sessions réelles.",
  "App metadata saved. The shortcode and menu were not changed.":
    "Informations de l’application enregistrées. Le code court et le menu restent inchangés.",
  "App identity": "Identité de l’application",
  "Only admins can change app metadata or activation status.":
    "Seuls les administrateurs peuvent modifier les informations ou l’état d’activation.",
  "Assigned shortcode (immutable)": "Code court attribué (non modifiable)",
  "This globally unique digit string is assigned to the app. Renaming does not change its menu or telco provisioning. No shortcode reassignment is available.":
    "Cette chaîne numérique unique est attribuée à l’application. Le renommage ne modifie ni son menu ni son attribution télécom. La réattribution du code court n’est pas disponible.",
  "Save app settings": "Enregistrer les paramètres",
  "Session availability": "Disponibilité des sessions",
  "This app accepts new real sessions.":
    "Cette application accepte les nouvelles sessions réelles.",
  "This app refuses new real sessions.":
    "Cette application refuse les nouvelles sessions réelles.",
  "Existing sessions continue when an app is paused or draft.":
    "Les sessions existantes continuent si l’application est en pause ou en brouillon.",
  "Activation manages this app’s assigned code in the orchestration layer. It does not register or provision the code with a telco.":
    "L’activation gère le code attribué dans l’orchestration. Elle n’enregistre pas le code auprès d’un opérateur télécom et n’en attribue aucun.",
  'Activate "{0}" ({1}) to accept new real sessions? This does not provision the telco code.':
    "Activer « {0} » ({1}) pour accepter de nouvelles sessions réelles ? Cela n’attribue pas de code télécom.",
  "Activate app": "Activer l’application",
  'Pause "{0}" ({1})? New real sessions will be refused; existing sessions continue.':
    "Mettre « {0} » ({1}) en pause ? Les nouvelles sessions seront refusées ; les sessions existantes continueront.",
  "Pause app": "Mettre l’application en pause",
  "App ID": "ID de l’application",
  "Customer ID": "ID du client",
  "Published menu": "Menu publié",
  "Discard unsaved business profile changes?":
    "Abandonner les modifications non enregistrées du profil de l’entreprise ?",
  "Back to My apps": "Retour à mes applications",
  "Refresh verification": "Actualiser la vérification",
  "Submit your business details and required documents. Only the platform operator can approve production access.":
    "Soumettez les informations et documents requis de votre entreprise. Seul l’opérateur de la plateforme peut autoriser l’accès à la production.",
  "Loading verification…": "Chargement de la vérification…",
  "This deployment-managed customer retains its existing access. New customers must complete the verification workflow.":
    "Ce client géré par le déploiement conserve son accès existant. Les nouveaux clients doivent suivre le processus de vérification.",
  "Production access": "Accès à la production",
  "· Next review:": "· Prochain examen :",
  ". Updating approved details or documents requires a new review.":
    ". Modifier les informations ou documents approuvés nécessite un nouvel examen.",
  "Business profile": "Profil de l’entreprise",
  "Profile saved. Submit it for review after uploading documents.":
    "Profil enregistré. Soumettez-le pour examen après avoir ajouté les documents.",
  "Save business profile": "Enregistrer le profil",
  "Private documents": "Documents privés",
  "PDF, PNG or JPEG; maximum 5 MB. Downloads are authenticated attachments. Requirements must be configured for your jurisdiction.":
    "PDF, PNG ou JPEG ; 5 Mo maximum. Les téléchargements sont authentifiés. Les exigences doivent être configurées selon votre juridiction.",
  "Choose a document of at most 5 MB.":
    "Choisissez un document de 5 Mo maximum.",
  "Private document uploaded.": "Document privé ajouté.",
  "Document category": "Catégorie du document",
  "Document file": "Fichier du document",
  "Document expiry (if applicable)": "Expiration du document (si applicable)",
  "Upload private document": "Ajouter un document privé",
  "KB · Expiry:": "Ko · Expiration :",
  "Download document": "Télécharger le document",
  "Delete this verification document? Approval will require a new review.":
    "Supprimer ce document de vérification ? L’approbation nécessitera un nouvel examen.",
  "Delete document": "Supprimer le document",
  "Submit this profile and documents for operator review? Editing will be locked until a decision.":
    "Soumettre ce profil et les documents à l’opérateur ? La modification sera bloquée jusqu’à sa décision.",
  "Submitted for operator review.": "Soumis à l’opérateur pour examen.",
  "Submit for review": "Soumettre pour examen",
  "Verification history": "Historique de vérification",
  "Recorded verification activity.": "Activité de vérification enregistrée.",
  Overview: "Vue d’ensemble",
  "Menu Studio": "Studio de menus",
  "AI Assistant": "Assistant IA",
  "Versions / Audit": "Versions / Journal",
  "Applications & Actions": "Connexions",
  "Delivery / Outbox": "Livraison / Outbox",
  "App settings": "Paramètres de l’app",
  "Expand navigation": "Développer la navigation",
  "Collapse navigation": "Réduire la navigation",
  "Your menu. A better signal.": "Votre menu. Un meilleur signal.",
  "Design, test and improve every conversation — with you in control.":
    "Concevez, testez et améliorez chaque conversation — en gardant le contrôle.",
  "Connect to your workspace": "Connexion à votre espace",
  "Customer-service bearer token": "Jeton bearer du service client",
  "Connect workspace": "Connecter l’espace",
  Publish: "Publier",
  "Save draft": "Enregistrer le brouillon",
  "Save changes": "Enregistrer",
  "Delete draft": "Supprimer le brouillon",
  "Reload live menu": "Recharger le menu publié",
  "Local changes": "Modifications locales",
  "Working copy": "Copie de travail",
  "A visual workspace for your live, customer-defined USSD configuration.":
    "Un espace visuel pour votre configuration USSD réelle.",
  "Describe your intent. Review every change. Apply only when you’re ready.":
    "Décrivez votre intention. Vérifiez les changements. Appliquez-les quand vous êtes prêt.",
  "An explicit history of publications, drafts and workspace activity.":
    "Historique des publications, brouillons et activités de l’espace.",
  "Configure HTTP application workflows for your XML-RPC USSD orchestration.":
    "Configurez les applications HTTP pour votre orchestration USSD XML-RPC.",
  "Durable end-of-session delivery, reported by the backend.":
    "Livraison durable en fin de session, rapportée par le serveur.",
  "Manage app identity and availability, independently of menu publication.":
    "Gérez l’identité et la disponibilité de l’app indépendamment de la publication.",
  "Publish this configuration?": "Publier cette configuration ?",
  "This will replace the live menu. Publication is explicit and requires base version":
    "Cela remplacera le menu en production. La publication est explicite et nécessite que la version de base",
  "to still be current.": "soit toujours actuelle.",
  "Saved draft:": "Brouillon enregistré :",
  "Saving, restoring a version and applying AI proposals never publish automatically.":
    "Enregistrer, restaurer une version ou appliquer une proposition IA ne publie jamais automatiquement.",
  "Publication did not complete.": "La publication n’a pas abouti.",
  "Confirm publication": "Confirmer la publication",
  "Save menu draft": "Enregistrer un brouillon du menu",
  "Save all working menu changes, including this node. The published USSD menu will not change.":
    "Enregistrez toutes les modifications du menu, y compris ce nœud. Le menu USSD publié reste inchangé.",
  "Draft name": "Nom du brouillon",
  "Draft was not saved.": "Le brouillon n’a pas été enregistré.",
  "Delete saved draft?": "Supprimer le brouillon enregistré ?",
  "Permanently delete": "Supprimer définitivement",
  "? Your working configuration and published menu will not change.":
    " ? Votre configuration de travail et le menu publié restent inchangés.",
  "Discard unparsed JSON or unsaved app settings before leaving this screen? Parsed menu changes will be preserved.":
    "Abandonner le JSON non analysé ou les paramètres non enregistrés avant de quitter cet écran ? Les modifications du menu déjà analysées seront conservées.",
  "Discard unsaved changes and leave this app? App-local drafts, AI review and simulator state will be cleared.":
    "Abandonner les modifications non enregistrées et quitter cette application ? Les brouillons locaux, les propositions IA et l’état du simulateur seront effacés.",
  "Customer identity is missing from /me. Sign in with a customer-associated token.":
    "L’identité du client est absente de /me. Connectez-vous avec un jeton associé à un client.",
  "Replace your unsaved working changes with this draft?":
    "Remplacer vos modifications non enregistrées par ce brouillon ?",
  "Draft loaded locally. The published menu has not changed.":
    "Brouillon chargé localement. Le menu publié reste inchangé.",
  "Discard unsaved working changes and reload the published menu?":
    "Abandonner les modifications non enregistrées et recharger le menu publié ?",
  "Published menu reloaded.": "Menu publié rechargé.",
  "Draft saved. Nothing has been published.":
    "Brouillon enregistré. Rien n’a été publié.",
  "Saved draft deleted. Your working configuration and published menu are unchanged.":
    "Brouillon enregistré supprimé. Votre configuration de travail et le menu publié restent inchangés.",
  "Version {0} published successfully.": "Version {0} publiée avec succès.",
  "Replace unsaved working changes with this historical version?":
    "Remplacer les modifications non enregistrées par cette version historique ?",
  "Restored version {0}": "Version restaurée {0}",
  "Version {0} restored into your local draft against current version {1}. Save it to persist; it is not published.":
    "Version {0} restaurée dans votre brouillon local sur la version actuelle {1}. Enregistrez-la pour la conserver ; elle n’est pas publiée.",
  "Proposal ready for review. Your working menu and publication have not changed.":
    "Proposition prête à vérifier. Votre menu de travail et le menu publié restent inchangés.",
  "AI proposal applied locally. Review in Menu Studio and save a draft; publishing remains a separate action.":
    "Proposition IA appliquée localement. Vérifiez-la dans le Studio de menus et enregistrez un brouillon ; la publication reste distincte.",
  'Retry outbox delivery "{0}"? The backend may resend the configured application request.':
    "Réessayer la livraison « {0} » ? Le serveur peut renvoyer la requête de l’application configurée.",
  "Retry requested for delivery {0}.":
    "Nouvelle tentative demandée pour la livraison {0}.",
  "Interface language": "Langue de l’interface",
  "USSD EXPERIENCE PLATFORM": "PLATEFORME D’EXPÉRIENCE USSD",
  "CONFIGURABLE. CONNECTED. AI-FIRST.":
    "CONFIGURABLE. CONNECTÉE. AXÉE SUR L’IA.",
  "Visual design": "Conception visuelle",
  "Reviewed intelligence": "Intelligence vérifiée",
  "Explicit publishing": "Publication explicite",
  "Built for meaningful conversations. Designed for clarity.":
    "Pour des conversations utiles. Conçue pour la clarté.",
  "Use your customer-service token to load the live configuration. Your role determines which actions are available.":
    "Utilisez votre jeton du service client pour charger la configuration publiée. Votre rôle détermine les actions disponibles.",
  "Sign in with SSO": "Se connecter avec SSO",
  "Production access uses your invited, verified SSO identity.":
    "L’accès à la production utilise votre identité SSO vérifiée et invitée.",
  "Enter your access token": "Saisissez votre jeton d’accès",
  "Token stays in memory only. Refreshing the page requires signing in again.":
    "Le jeton reste uniquement en mémoire. Actualiser la page nécessite une nouvelle connexion.",
  "API connection": "Connexion à l’API",
  "· Refreshing…": "· Actualisation…",
  "Loading live data…": "Chargement des données…",
  "No records yet.": "Aucun enregistrement.",
  "Workspace navigation": "Navigation de l’espace de travail",
  "Close navigation": "Fermer la navigation",
  "Assigned shortcode {0}": "Code court attribué {0}",
  "Main navigation": "Navigation principale",
  AI: "IA",
  "Human intent. AI precision.": "Intention humaine. Précision de l’IA.",
  "Propose with AI. Review the diff. You decide what ships.":
    "Proposez avec l’IA. Vérifiez les différences. Vous décidez de la publication.",
  "Open assistant": "Ouvrir l’assistant",
  "Open navigation": "Ouvrir la navigation",
  "Selected app workspace": "Espace de l’application sélectionnée",
  App: "Application",
  "Switch app": "Changer d’application",
  "API authenticated": "API authentifiée",
  Connected: "Connecté",
  "Draft app": "Application en brouillon",
  "Paused app": "Application en pause",
  "· New real sessions are disabled. Existing sessions continue. Menu publication does not activate the app.":
    "· Les nouvelles sessions réelles sont désactivées. Les sessions existantes continuent. Publier le menu n’active pas l’application.",
  "DESIGN & CONFIGURE": "CONCEVOIR ET CONFIGURER",
  "INTELLIGENCE, WITH INTENTION": "UNE INTELLIGENCE MAÎTRISÉE",
  "TRACEABLE BY DESIGN": "LA TRAÇABILITÉ PAR CONCEPTION",
  "YOUR CONVERSATION CONTROL CENTER":
    "LE CENTRE DE CONTRÔLE DE VOS CONVERSATIONS",
  "Sessions and publication belong to this app. Request and error counters cover all apps in the current worker.":
    "Les sessions et publications appartiennent à cette application. Les compteurs de requêtes et d’erreurs couvrent toutes les applications du processus serveur.",
  "Refresh data": "Actualiser les données",
  "Action could not complete.": "L’action n’a pas abouti.",
  "Dismiss error": "Fermer l’erreur",
  "Dismiss notification": "Fermer la notification",
  "A JSON editor contains unparsed changes. Correct it before saving, publishing or requesting a proposal. Unparsed text is not part of the working menu.":
    "Un éditeur JSON contient des modifications non analysées. Corrigez-les avant d’enregistrer, de publier ou de demander une proposition. Le texte non analysé ne fait pas partie du menu de travail.",
  "LIVE CONFIGURATION": "CONFIGURATION PUBLIÉE",
  "Unnamed configuration": "Configuration sans nom",
  "Your published service, visualized. Your next improvement, one draft away.":
    "Votre service publié, visualisé. Votre prochaine amélioration commence par un brouillon.",
  "Open Menu Studio": "Ouvrir le Studio de menus",
  Unavailable: "Indisponible",
  "Live service metrics": "Indicateurs du service publié",
  "Total requests": "Total des requêtes",
  "Current worker · all apps": "Processus actuel · toutes les applications",
  "Active sessions": "Sessions actives",
  "Selected app only": "Application sélectionnée uniquement",
  "Total errors": "Total des erreurs",
  "Published version": "Version publiée",
  "Live data unavailable": "Données du service indisponibles",
  "Configuration at a glance": "La configuration en bref",
  "Customer-defined nodes": "Nœuds définis par le client",
  "Entry menu": "Menu d’entrée",
  "Shared variables": "Variables partagées",
  "Working base version": "Version de base de travail",
  Database: "Base de données",
  Redis: "Redis",
  Enabled: "Activé",
  Disabled: "Désactivé",
  "configuration issue(s) to review": "problème(s) de configuration à vérifier",
  "Local graph checks passed": "Vérifications locales du graphe réussies",
  "Recent activity": "Activité récente",
  "View all": "Tout afficher",
  " · v{0}": " · v{0}",
  "A thoughtful way to ship changes": "Une méthode maîtrisée pour publier",
  "Design locally → validate → save a draft → review → explicitly publish.":
    "Concevoir localement → valider → enregistrer un brouillon → vérifier → publier explicitement.",
  "Explore AI assistant": "Découvrir l’assistant IA",
  "base v": "base v",
  "Saved draft": "Brouillon enregistré",
  "Only an admin with publication permission can publish.":
    "Seul un administrateur autorisé peut publier.",
  "Resolve validation issues before publishing.":
    "Corrigez les problèmes de validation avant de publier.",
  "Draft management": "Gestion des brouillons",
  "Saved drafts": "Brouillons enregistrés",
  "Select saved draft": "Sélectionner un brouillon",
  "Choose a draft…": "Choisir un brouillon…",
  "· base v": "· base v",
  "Reload draft": "Recharger le brouillon",
  "Draft title": "Titre du brouillon",
  "Name your draft": "Nommez votre brouillon",
  "validation issue(s) — saving, publishing and AI proposals are disabled":
    "problème(s) de validation — l’enregistrement, la publication et les propositions IA sont désactivés",
  "Menu canvas": "Canevas du menu",
  "nodes · Drag to arrange preview": "nœuds · glisser pour organiser l’aperçu",
  "The simulator uses only this working configuration. Unsupported branches remain unsupported. Canvas positions are visual only.":
    "Le simulateur utilise uniquement cette configuration de travail. Les branches non vérifiées restent non prises en charge. Les positions du canevas sont uniquement visuelles.",
  "Review, save & publish in Menu Studio":
    "Vérifier, enregistrer et publier dans le Studio de menus",
  "configuration issue(s)": "problème(s) de configuration",
  "Completion delivery outbox": "File de livraison de fin de session",
  records: "enregistrements",
  record: "enregistrement",
  "Configured actions queued after a USSD session ends, not SMS messages or menu history. Refresh to retrieve their current status.":
    "Actions configurées mises en file à la fin d’une session USSD, et non SMS ou historique de menus. Actualisez pour obtenir leur état actuel.",
  "Failed deliveries retry automatically. After five failed attempts, they are marked dead. Only admins can explicitly request a retry.":
    "Les livraisons échouées sont réessayées automatiquement. Après cinq échecs, elles sont arrêtées. Seuls les administrateurs peuvent demander une nouvelle tentative.",
  "Completion delivery records":
    "Enregistrements de livraison de fin de session",
  "Completion deliveries": "Livraisons de fin de session",
  Delivery: "Livraison",
  Status: "État",
  Attempts: "Tentatives",
  "Next attempt": "Prochaine tentative",
  "Last error": "Dernière erreur",
  Action: "Action",
  "Request retry: delivery {0}":
    "Demander une nouvelle tentative : livraison {0}",
  "Request retry": "Demander une nouvelle tentative",
  "Load a saved configuration locally to inspect or edit it. Published menus remain unchanged.":
    "Chargez une configuration enregistrée localement pour l’inspecter ou la modifier. Les menus publiés restent inchangés.",
  "Saved draft records": "Enregistrements des brouillons",
  Title: "Titre",
  "Base version": "Version de base",
  "Created by": "Créé par",
  Created: "Création",
  "Load locally: {0}": "Charger localement : {0}",
  "Load locally": "Charger localement",
  "Published versions": "Versions publiées",
  "Restore loads a working copy. Save it as a draft; publishing is always separate.":
    "La restauration charge une copie de travail. Enregistrez-la en brouillon ; la publication reste distincte.",
  "Published version records": "Enregistrements des versions publiées",
  Version: "Version",
  Live: "En production",
  Actor: "Auteur",
  "Restore into draft: version {0}":
    "Restaurer dans un brouillon : version {0}",
  "Restore into draft": "Restaurer dans un brouillon",
  "Audit trail": "Journal d’audit",
  "Read-only, backend-recorded workspace activity.":
    "Activité de l’espace enregistrée par le serveur, en lecture seule.",
  "Audit trail records": "Enregistrements du journal d’audit",
  Event: "Événement",
  Timestamp: "Horodatage",
  "Customer-defined conversations": "Conversations définies par le client",
  "Nothing publishes without confirmation.":
    "Rien n’est publié sans confirmation.",
  "The API does not support paged records. Refresh after the API is updated.":
    "L’API ne prend pas en charge la pagination. Actualisez après sa mise à jour.",
  "Record totals are unavailable.":
    "Le nombre total d’enregistrements est indisponible.",
  "Sort by": "Trier par",
  "{0}: sort by": "{0} : trier par",
  Order: "Ordre",
  "{0}: sort order": "{0} : ordre du tri",
  Ascending: "Croissant",
  Descending: "Décroissant",
  "Retry loading {0}": "Réessayer le chargement de {0}",
  "Try again": "Réessayer",
  "Trying again…": "Nouvelle tentative…",
  "Loading records…": "Chargement des enregistrements…",
  "No records.": "Aucun enregistrement.",
  "Rows per page": "Lignes par page",
  "{0}: rows per page": "{0} : lignes par page",
  "{0}–{1} of {2} records · Page {3} of {4}":
    "{0}–{1} sur {2} enregistrements · Page {3} sur {4}",
  "{0}: first page": "{0} : première page",
  "First page": "Première page",
  "{0}: previous page": "{0} : page précédente",
  "Previous page": "Page précédente",
  "{0}: next page": "{0} : page suivante",
  "Next page": "Page suivante",
  "{0}: last page": "{0} : dernière page",
  "Last page": "Dernière page",
  "Advanced orchestration configuration. No application call is made here. Connector hosts must be deployment-allowlisted; the backend validates targets. Secrets are environment references only.":
    "Configuration avancée de l’orchestration. Aucun appel d’application n’est effectué ici. Les hôtes des connecteurs doivent être autorisés dans le déploiement ; le serveur valide les cibles. Les secrets sont uniquement des références d’environnement.",
  "Read-only access. Connector and workflow changes require editor or admin permission.":
    "Accès en lecture seule. Modifier les connecteurs et actions nécessite un accès éditeur ou administrateur.",
  "Application connectors": "Connecteurs d’applications",
  configured: "configuré(s)",
  "HTTP applications used during USSD navigation and durable completion delivery.":
    "Applications HTTP utilisées pendant la navigation USSD et la livraison durable de fin de session.",
  "No connectors configured by the backend or customer.":
    "Aucun connecteur configuré par le serveur ou le client.",
  "Delete connector {0}": "Supprimer le connecteur {0}",
  "Remove or reassign actions referencing this connector first.":
    "Retirez ou réaffectez d’abord les actions utilisant ce connecteur.",
  'Delete connector "{0}" from this working copy?':
    "Supprimer le connecteur « {0} » de cette copie de travail ?",
  "ID:": "ID :",
  "Friendly name": "Nom lisible",
  "{0} friendly name": "{0} : nom lisible",
  "For example, Billing API": "Par exemple, API de facturation",
  "Base URL": "URL de base",
  "{0} base URL": "{0} : URL de base",
  "Auth secret environment reference":
    "Référence d’environnement du secret d’authentification",
  "{0} auth secret reference": "{0} : référence du secret d’authentification",
  "Timeout (seconds)": "Délai d’attente (secondes)",
  "{0} timeout seconds": "{0} : délai en secondes",
  "New connector name": "Nom du nouveau connecteur",
  "Add connector": "Ajouter un connecteur",
  "Workflow actions": "Actions du processus",
  "Actions may run synchronously on navigation. Completion hooks are delivered by the backend’s durable outbox, never by this browser.":
    "Les actions peuvent s’exécuter pendant la navigation. Les actions de fin de session sont livrées par la file durable du serveur, jamais par ce navigateur.",
  "No application actions configured.":
    "Aucune action d’application configurée.",
  "Delete action {0}": "Supprimer l’action {0}",
  "Remove this action’s node, choice and session assignments before deleting it.":
    "Retirez les affectations de cette action aux nœuds, choix et sessions avant de la supprimer.",
  'Delete action "{0}" from this working copy?':
    "Supprimer l’action « {0} » de cette copie de travail ?",
  "For example, Check balance": "Par exemple, Vérifier le solde",
  Connector: "Connecteur",
  "{0} connector": "{0} : connecteur",
  "Select a connector": "Sélectionner un connecteur",
  Method: "Méthode",
  "{0} method": "{0} : méthode",
  "Relative path": "Chemin relatif",
  "{0} path": "{0} : chemin",
  "{0} body JSON": "{0} : corps JSON",
  "Body templates can use": "Les modèles de corps peuvent utiliser",
  "and declared variables. No value is substituted or sent here.":
    "et les variables déclarées. Aucune valeur n’est remplacée ni envoyée ici.",
  "{0} response variable mappings JSON":
    "{0} : correspondances JSON des variables de réponse",
  "Map a declared variable name to a JSON pointer, for example /data/balance. Declare variables in Menu Studio.":
    "Associez une variable déclarée à un pointeur JSON, par exemple /data/balance. Déclarez les variables dans le Studio de menus.",
  "Error destination": "Destination d’erreur",
  "{0} error destination": "{0} : destination d’erreur",
  "No explicit error destination": "Aucune destination d’erreur explicite",
  "{0} idempotent": "{0} : idempotence",
  "Idempotent receiver": "Récepteur idempotent",
  "Required for non-GET methods. The receiving application must honor the backend’s Idempotency-Key.":
    "Requis pour les méthodes autres que GET. L’application réceptrice doit respecter l’en-tête Idempotency-Key du serveur.",
  "New action name": "Nom de la nouvelle action",
  "Add action": "Ajouter une action",
  "Session completion delivery": "Livraison de fin de session",
  "Session completion actions": "Actions de fin de session",
  "These assignments only configure delivery. Saving does not execute actions; explicit publication is required to change the live service.":
    "Ces affectations configurent uniquement la livraison. Enregistrer n’exécute aucune action ; une publication explicite est requise pour modifier le service.",
  "Expected a JSON {0}.": "Un JSON de type {0} est requis.",
  "Invalid JSON.": "JSON invalide.",
  "JSON {0}. Only successfully parsed values enter the working configuration.":
    "JSON {0}. Seules les valeurs correctement analysées entrent dans la configuration de travail.",
  "Menu inspector": "Inspecteur du menu",
  "Inspector sections": "Sections de l’inspecteur",
  Node: "Nœud",
  "Shared settings": "Paramètres partagés",
  "Read-only access · Editing is disabled.":
    "Accès en lecture seule · Modification désactivée.",
  "Selected node": "Nœud sélectionné",
  " · entry": " · entrée",
  "Edit node {0}": "Modifier le nœud {0}",
  "Edit shared menu settings": "Modifier les paramètres partagés du menu",
  "Node ID": "ID du nœud",
  "Use a short label, such as Currency or Welcome. Not sent to the phone; unnamed nodes use a label derived from their ID.":
    "Utilisez un nom court comme Devise ou Accueil. Il n’est pas envoyé au téléphone ; les nœuds sans nom utilisent leur ID.",
  "Remove this node’s choices before making it terminal. Existing text has not been removed.":
    "Retirez les choix de ce nœud avant de le rendre terminal. Le texte existant reste conservé.",
  "Terminal node": "Nœud terminal",
  "Ends the session": "Termine la session",
  "Application workflow hooks": "Actions de l’application",
  "Node enter actions": "Actions d’entrée du nœud",
  "Node end actions": "Actions de fin du nœud",
  Choices: "Choix",
  Add: "Ajouter",
  Return: "Retour",
  "is added automatically. It goes to the previous visited menu; no choice needs configuring.":
    "est ajouté automatiquement. Il revient au menu précédemment visité ; aucun choix n’est à configurer.",
  "The configured 0 choice takes precedence over automatic Return.":
    "Le choix 0 configuré prévaut sur le retour automatique.",
  Choice: "Choix",
  "Configured choice": "Choix configuré",
  "Unsupported choice": "Choix non pris en charge",
  "Remove choice {0}": "Supprimer le choix {0}",
  Input: "Saisie",
  "Choice {0} input": "Choix {0} : saisie",
  Label: "Libellé",
  "Choice {0} label": "Choix {0} : libellé",
  Target: "Cible",
  "Choice {0} target": "Choix {0} : cible",
  "Unsupported / no verified target": "Non pris en charge / cible non vérifiée",
  "Choice {0} enabled": "Choix {0} : activation",
  "Unverified branch. Choose a real target to enable it. Its original label is retained.":
    "Branche non vérifiée. Choisissez une cible réelle pour l’activer. Le libellé original est conservé.",
  "Choice actions & conditional branches":
    "Actions du choix et branches conditionnelles",
  "Choice {0} actions": "Choix {0} : actions",
  "Choice {0} branches JSON": "Choix {0} : branches JSON",
  "Each rule has variable, equals (JSON scalar) and target. Navigation is evaluated by the backend after data retrieval. The local simulator does not infer action results.":
    "Chaque règle contient variable, equals (valeur JSON scalaire) et target. Le serveur évalue la navigation après récupération des données. Le simulateur local ne déduit pas les résultats des actions.",
  'Delete "{0}"? Incoming default choices retain their labels but become unsupported. Referencing branch rules are removed and action error destinations cleared.':
    "Supprimer « {0} » ? Les choix entrants conservent leurs libellés mais deviennent non pris en charge. Les règles de branchement correspondantes sont retirées et les destinations d’erreur effacées.",
  "Delete node": "Supprimer le nœud",
  "Add node": "Ajouter un nœud",
  "Supply your own text, then connect this node. No menu content is generated.":
    "Fournissez votre texte puis reliez ce nœud. Aucun contenu de menu n’est généré.",
  "Configuration name": "Nom de la configuration",
  "Automatic 0. Return": "0. Retour automatique",
  "Applies to every non-entry, non-terminal node. Uses the previous visited menu without repeating its enter actions. Existing 0 choices keep precedence.":
    "S’applique aux nœuds non initiaux et non terminaux. Utilise le menu précédemment visité sans répéter ses actions d’entrée. Les choix 0 existants restent prioritaires.",
  "Return label": "Libellé du retour",
  "Variables & prices": "Variables et tarifs",
  "Exact string values replace": "Les valeurs textuelles exactes remplacent",
  "in customer-defined text. No currency or price is inferred.":
    "dans les textes du client. Aucune devise ni aucun tarif n’est déduit.",
  "Variable {{0}}": "Variable {{0}}",
  "Remove variable {0}": "Supprimer la variable {0}",
  "Add variable": "Ajouter une variable",
  " · UNREACHABLE": " · INACCESSIBLE",
  "Menu text": "Texte du menu",
  "Menu choices": "Choix du menu",
  Unsupported: "Non pris en charge",
  "Returns to the previous visited menu": "Revient au menu précédemment visité",
  History: "Historique",
  "Session ends here": "La session se termine ici",
  "{0} enabled · {1} unsupported": "{0} activé(s) · {1} non pris en charge",
  "Canvas navigation views": "Vues de navigation du canevas",
  "Show all menus": "Afficher tous les menus",
  "Focus selected routes": "Afficher les routes sélectionnées",
  "Hide return arrows": "Masquer les flèches de retour",
  "Show return arrows": "Afficher les flèches de retour",
  "Reset layout": "Réinitialiser la disposition",
  Forward: "Aller",
  "Dashed: conditional": "Tirets : condition",
  "Dotted: action error": "Pointillés : erreur d’action",
  "Live menu graph": "Graphe du menu",
  "Automatic Return follows session history, not a fixed canvas arrow.":
    "Le retour automatique suit l’historique de la session, pas une flèche fixe du canevas.",
  "0. {0} goes back to the previous screen.":
    "0. {0} revient à l’écran précédent.",
  "Zoom in": "Zoom avant",
  "Zoom out": "Zoom arrière",
  "Fit view": "Ajuster la vue",
  "Phone simulator": "Simulateur de téléphone",
  "Reset simulator": "Réinitialiser le simulateur",
  "Local preview · No upstream session or connector call. Action-dependent navigation is not simulated.":
    "Aperçu local · Aucun appel de session ou de connecteur. La navigation dépendant d’actions n’est pas simulée.",
  "USSD · Preview": "USSD · Aperçu",
  "Simulated USSD response": "Réponse USSD simulée",
  "Ready to test": "Prêt à tester",
  "Start the preview, then use the dial pad or type an option.":
    "Démarrez l’aperçu puis utilisez le clavier ou saisissez une option.",
  "Start preview": "Démarrer l’aperçu",
  "Session ended. Reset to start again.":
    "Session terminée. Réinitialisez pour recommencer.",
  "Invalid input · Current node unchanged.":
    "Saisie invalide · Le nœud actuel reste inchangé.",
  "Unsupported local navigation: the route is unverified or requires application actions or conditional data. No connector was called and no action result is invented. This is a simulator notice, not an upstream USSD response.":
    "Navigation locale non prise en charge : la route n’est pas vérifiée ou nécessite des actions ou des données conditionnelles. Aucun connecteur n’a été appelé et aucun résultat n’est inventé. Ceci est un message du simulateur, pas une réponse USSD du service.",
  "Completion hooks are configured but will not execute in this local simulator.":
    "Des actions de fin de session sont configurées mais ne seront pas exécutées dans ce simulateur.",
  "USSD input": "Saisie USSD",
  "Enter option": "Saisir une option",
  "Empty input starts": "Une saisie vide démarre",
  "Delete last input character": "Effacer le dernier caractère",
  "Send USSD input": "Envoyer la saisie USSD",
  "Phone dial pad": "Clavier du téléphone",
  "* Star": "* Étoile",
  "# Hash": "# Dièse",
  "Awaiting an empty input": "En attente d’une saisie vide",
  "Unknown variable: {0}": "Variable inconnue : {0}",
  "Trusted backend rendering preview": "Aperçu du rendu serveur",
  "Requests /preview for the selected node with configured shared variables. This is rendering only, not a session or connector execution. The backend returns its USSD struct unchanged.":
    "Demande /preview pour le nœud sélectionné avec les variables partagées. Il s’agit uniquement du rendu, pas d’une session ni d’un appel de connecteur. La structure USSD renvoyée par le serveur reste inchangée.",
  "Render selected node": "Afficher le nœud sélectionné",
  "Action tooltips": "Infobulles des actions",
  "Choose document": "Choisir un document",
  "No document chosen": "Aucun document choisi",
  "Reserved credits awaiting reconciliation":
    "Crédits réservés en attente de rapprochement",
  "credits ·": "crédits ·",
  "Use verified provider usage. Enter zero only when evidence confirms no billable usage. This decision is audited.":
    "Utilisez l’utilisation vérifiée du fournisseur. Saisissez zéro uniquement si les preuves confirment l’absence d’utilisation facturable. Cette décision est auditée.",
  "Settle this reservation using the verified token counts?":
    "Régler cette réservation avec les nombres de tokens vérifiés ?",
  "Verified input tokens": "Tokens d’entrée vérifiés",
  "Verified output tokens": "Tokens de sortie vérifiés",
  "Cached input tokens": "Tokens d’entrée en cache",
  "Evidence reference and reason": "Référence de preuve et motif",
  "Reconcile reserved credits": "Rapprocher les crédits réservés",
  "Available balance: {0} credits.": "Solde disponible : {0} crédits.",
  "Individual AI credits": "Crédits IA individuels",
  "New users start with zero credits. Record a payment reference or an explicit promotional reason when granting credits; this is not a payment collection screen.":
    "Les nouveaux utilisateurs commencent avec zéro crédit. Indiquez une référence de paiement ou un motif promotionnel explicite pour toute attribution ; cet écran ne collecte pas de paiement.",
  "Credits granted. Available balance: {0}.":
    "Crédits attribués. Solde disponible : {0}.",
  "Customer user": "Utilisateur du client",
  "Choose a user": "Choisir un utilisateur",
  "Credits to grant": "Crédits à attribuer",
  "Payment reference or promotional reason":
    "Référence de paiement ou motif promotionnel",
  "Grant audited AI credits": "Attribuer des crédits IA audités",
  "No customer users are available for credit management.":
    "Aucun utilisateur disponible pour la gestion des crédits.",
  "Available balance:": "Solde disponible :",
  "credits.": "crédits.",
  "View user credit ledger": "Afficher le registre des crédits",
  "No credit activity recorded for this user.":
    "Aucune activité de crédit pour cet utilisateur.",
  credits: "crédits",
  "Submitted business details": "Informations de l’entreprise soumises",
  "Not supplied": "Non fourni",
  "Verification documents": "Documents de vérification",
  "No verification documents uploaded.":
    "Aucun document de vérification ajouté.",
  "Expiry:": "Expiration :",
  "Download verification document: {0} ({1})":
    "Télécharger le document de vérification : {0} ({1})",
  "Download verification document": "Télécharger le document de vérification",
  "Operator decision": "Décision de l’opérateur",
  "Existing deployment-managed access is preserved. New customers require the full approval workflow.":
    "L’accès existant géré par le déploiement est conservé. Les nouveaux clients doivent suivre toute la procédure d’approbation.",
  "Confirm {0} for this customer? Production permissions will change immediately.":
    "Confirmer {0} pour ce client ? Les autorisations de production changeront immédiatement.",
  "Decision recorded and production gate updated.":
    "Décision enregistrée et autorisation de production mise à jour.",
  Decision: "Décision",
  "Decision reason": "Motif de la décision",
  "Next verification review": "Prochain examen de vérification",
  "Record decision": "Enregistrer la décision",
  "Waiting for the customer to submit or correct their application.":
    "En attente de la soumission ou de la correction du dossier par le client.",
  "Invite a customer user": "Inviter un utilisateur du client",
  "User invitations become available after production approval.":
    "Les invitations deviennent disponibles après l’approbation pour la production.",
  "User email": "Adresse e-mail de l’utilisateur",
  "User role": "Rôle de l’utilisateur",
  Viewer: "Lecteur",
  Editor: "Éditeur",
  Admin: "Administrateur",
  "Record user invitation": "Enregistrer l’invitation",
  "Servinexa · Operator": "Servinexa · Opérateur",
  "Restricted customer verification and AI credit administration.":
    "Administration restreinte de la vérification des clients et des crédits IA.",
  "Accessibility navigation": "Navigation d’accessibilité",
  "Skip to main content": "Aller au contenu principal",
  "Discard unsaved customer registration details?":
    "Abandonner les informations non enregistrées du nouveau client ?",
  "SERVINEXA · OPERATOR": "SERVINEXA · OPÉRATEUR",
  "Customer administration": "Administration des clients",
  "Application availability": "Disponibilité de l’application",
  Administration: "Administration",
  "Operator navigation": "Navigation de l’opérateur",
  "Back to administration": "Retour à l’administration",
  "WhatsApp App Review test": "Test WhatsApp pour l’examen Meta",
  Customer: "Client",
  Verification: "Vérification",
  Actions: "Actions",
  "Customer pages": "Pages de clients",
  "Review {0}": "Examiner {0}",
  "No customers to review yet": "Aucun client à examiner pour le moment",
  "Refresh to check for new customers, or register a customer. Registration does not grant Production access.":
    "Actualisez pour rechercher de nouveaux clients ou inscrivez un client. L’inscription ne donne pas accès à la Production.",
  "Return to the previous page to see earlier customers.":
    "Revenez à la page précédente pour retrouver les clients précédents.",
  "Restricted operator deployment. Customer credentials cannot grant operator access.":
    "Déploiement réservé aux opérateurs. Les identifiants des clients ne donnent pas accès à l’administration.",
  "Connecting to the operator portal...": "Connexion au portail opérateur…",
  "Sign in with operator SSO": "Se connecter avec le SSO opérateur",
  "Development operator token": "Jeton opérateur de développement",
  "Connect operator portal": "Connecter le portail opérateur",
  "Servinexa · Administration": "Servinexa · Administration",
  "Refresh customers": "Actualiser les clients",
  "Register customer": "Inscrire un client",
  "Customer onboarding": "Inscription des clients",
  "Onboard new customer": "Ajouter un nouveau client",
  "This portal reviews customer verification and manages individual AI credits. USSD apps and menu editing live in the separate customer deployment.":
    "Ce portail vérifie les dossiers clients et gère les crédits IA individuels. Les applications USSD et les menus sont gérés dans le portail client distinct.",
  "Processing operator request...": "Traitement de la demande opérateur…",
  "Invitation recorded": "Invitation enregistrée",
  ". The user can sign in to the customer portal with their verified SSO email. No email has been sent automatically.":
    ". L’utilisateur peut se connecter au portail client avec son e-mail SSO vérifié. Aucun e-mail n’a été envoyé automatiquement.",
  "Development-only credential, shown once. Copy it before leaving this screen.":
    "Identifiant de développement affiché une seule fois. Copiez-le avant de quitter cet écran.",
  "Development customer token": "Jeton client de développement",
  "Development credential copied.": "Identifiant de développement copié.",
  "Copy development credential": "Copier l’identifiant de développement",
  "Register business": "Inscrire l’entreprise",
  "Cancel onboarding": "Annuler l’inscription",
  "Customer created with a generated UID. Production access is blocked until approval.":
    "Client créé avec un UID généré. L’accès à la production reste bloqué jusqu’à l’approbation.",
  "Create customer and onboarding invitation":
    "Créer le client et l’invitation",
  "No customers on this page.": "Aucun client sur cette page.",
  "Customer verification queue": "File de vérification des clients",
  "Deployment-managed customer": "Client géré par le déploiement",
  "· Existing access preserved": "· Accès existant conservé",
  Review: "Examiner",
  "Previous customers": "Clients précédents",
  "Next customers": "Clients suivants",
  "Back to customers": "Retour aux clients",
  "Refresh customer": "Actualiser le client",
  Production: "Production",
  "· Next review": "· Prochain examen",
  "Audited verification history": "Historique de vérification audité",
  "No verification activity recorded.":
    "Aucune activité de vérification enregistrée.",
  "Recorded activity.": "Activité enregistrée.",
  "Unnamed node": "Nœud sans nom",
  "Unnamed connector": "Connecteur sans nom",
  "Unnamed action": "Action sans nom",
  "Technical details": "Détails techniques",
  "Technical details for {0}: {1}": "Détails techniques pour {0} : {1}",
  "Connector ID": "ID du connecteur",
  "Action ID": "ID de l’action",
  "Copy {0} for {1}": "Copier {0} pour {1}",
  "Copy ID": "Copier l’ID",
  "ID copied.": "ID copié.",
  "Copy unavailable. Select and copy the ID.":
    "Copie indisponible. Sélectionnez et copiez l’ID.",
  Authentication: "Authentification",
  "Connector hosts must be deployment-allowlisted; secrets are backend environment references only. External calls happen only after you explicitly confirm a test request. Editing and saving never execute integrations.":
    "Les hôtes doivent être autorisés par le déploiement ; les secrets restent des références d’environnement du serveur. Un appel externe nécessite votre confirmation explicite. Modifier ou enregistrer n’exécute jamais les intégrations.",
  "Test connector": "Tester le connecteur",
  Save: "Enregistrer",
  Settings: "Paramètres",
  Draft: "Brouillon",
  Saved: "Enregistré",
  "Send test": "Envoyer un test",
  "{0} for {1}": "{0} pour {1}",
  "Test action": "Tester l’action",
  "Terminal menu": "Menu terminal",
  Menu: "Menu",
  "Show fewer choices": "Afficher moins de choix",
  "Show {0} more choices": "Afficher {0} choix supplémentaires",
  "Send test for {0}": "Envoyer un test pour {0}",
  "Send test request": "Envoyer la requête de test",
  "Testing…": "Test en cours…",
  "Send a real test request for {0}? The external system may change its data. Use a safe test endpoint and sample data. No menu is saved or published.":
    "Envoyer une vraie requête de test pour {0} ? Le système externe peut modifier ses données. Utilisez un point d’accès de test sûr et des données fictives. Aucun menu n’est enregistré ou publié.",
  "Tests use these unsaved settings and call the real external system once. Use sandbox endpoints and dummy data. Saving and assigning actions never sends test requests.":
    "Les tests utilisent ces paramètres non enregistrés et appellent une seule fois le système externe. Utilisez des points d’accès de test et des données fictives. Enregistrer ou affecter une action n’envoie jamais de requête de test.",
  "Safe GET probe path": "Chemin GET de vérification sans danger",
  "Test path for {0}": "Chemin de test pour {0}",
  "Use a harmless health or lookup endpoint. A connector probe checks HTTP access and authentication, not every action.":
    "Utilisez un point d’accès sans danger de santé ou de consultation. Cette vérification teste l’accès HTTP et l’authentification, pas toutes les actions.",
  "Sample variables for {0}": "Variables fictives pour {0}",
  "Sample values are temporary. The backend generates a separate test session and Idempotency-Key; live sessions are not changed.":
    "Ces valeurs sont temporaires. Le serveur crée une session de test et une clé Idempotency-Key distinctes ; les sessions réelles ne sont pas modifiées.",
  "Test succeeded for these settings.": "Test réussi pour ces paramètres.",
  "Test failed: {0}": "Échec du test : {0}",
  "HTTP {0} · {1} ms · {2} bytes": "HTTP {0} · {1} ms · {2} octets",
  "No response": "Aucune réponse",
  "Response bodies and mapped values are withheld to protect credentials and personal data. Mapping names and types confirm successful extraction. Results apply only to these settings; they are not a production approval.":
    "Le corps de réponse et les valeurs extraites restent masqués pour protéger les secrets et les données personnelles. Les noms et types confirment l’extraction. Les résultats concernent uniquement ces paramètres et ne constituent pas une approbation de production.",
  String: "Texte",
  Number: "Nombre",
  Boolean: "Booléen",
  Null: "Nul",
  "Select a connector to see the destination.":
    "Sélectionnez un connecteur pour voir la destination.",
  "For body or parameter credentials, use {0}. Only customer-approved backend references are resolved.":
    "Pour les secrets du corps ou des paramètres, utilisez {0}. Seules les références du serveur approuvées pour ce client sont résolues.",
  "{0}: secret templates require CONNECTOR_ environment references.":
    "{0} : les variables secrètes nécessitent des références d’environnement CONNECTOR_.",
  "{0}: secret templates cannot be used in request paths.":
    "{0} : les variables secrètes ne peuvent pas être utilisées dans le chemin de la requête.",
  "{0} authentication": "Authentification de {0}",
  "No authentication": "Sans authentification",
  "Header value (existing integration)":
    "Valeur d’en-tête (intégration existante)",
  "Bearer token": "Jeton Bearer",
  "Basic authentication": "Authentification Basic",
  "API key": "Clé API",
  "Username environment reference":
    "Référence d’environnement du nom d’utilisateur",
  "{0} username secret reference": "Référence du nom d’utilisateur de {0}",
  "API-key location": "Emplacement de la clé API",
  "{0} API-key location": "Emplacement de la clé API de {0}",
  Header: "En-tête",
  "Query parameter": "Paramètre de requête",
  "Authentication header / parameter name":
    "Nom de l’en-tête / du paramètre d’authentification",
  "{0} authentication name": "Nom d’authentification de {0}",
  "Enter environment reference names only. Bearer and Basic prefixes are added by the backend; Header value sends the complete stored value.":
    "Saisissez uniquement les noms des références d’environnement. Le serveur ajoute les préfixes Bearer et Basic ; Valeur d’en-tête envoie la valeur stockée complète.",
  "Default headers": "En-têtes par défaut",
  "{0} default headers": "En-têtes par défaut de {0}",
  "Default query parameters": "Paramètres de requête par défaut",
  "{0} default query parameters": "Paramètres de requête par défaut de {0}",
  "Path, headers, parameters and bodies accept variable templates. Path values are URL-encoded; JSON preserves typed values.":
    "Le chemin, les en-têtes, les paramètres et le corps acceptent des variables. Les valeurs du chemin sont encodées pour l’URL ; JSON conserve les types des valeurs.",
  "Available request variables": "Variables de requête disponibles",
  "Request headers": "En-têtes de la requête",
  "{0} headers": "En-têtes de {0}",
  "Action headers override connector defaults by name. Authentication and Idempotency-Key remain backend-managed.":
    "Les en-têtes de l’action remplacent ceux du connecteur portant le même nom. L’authentification et Idempotency-Key restent gérés par le serveur.",
  "Query parameters": "Paramètres de requête",
  "{0} query parameters": "Paramètres de requête de {0}",
  "Request body format": "Format du corps de la requête",
  "{0} body format": "Format du corps de {0}",
  "Existing behavior (GET query / JSON body)":
    "Comportement existant (paramètres GET / corps JSON)",
  "No body": "Sans corps",
  "JSON (object, array or value)": "JSON (objet, tableau ou valeur)",
  "Form URL-encoded": "Formulaire encodé pour l’URL",
  "Multipart text fields": "Champs texte multipart",
  "Raw text / XML": "Texte brut / XML",
  "{0} body fields": "Champs du corps de {0}",
  "Multipart supports text fields, not file uploads. The backend generates the boundary and Content-Type.":
    "Le format multipart prend en charge les champs texte, pas l’envoi de fichiers. Le serveur génère le séparateur et Content-Type.",
  "Raw body": "Corps brut",
  "{0} raw body": "Corps brut de {0}",
  "Content-Type (optional override)": "Content-Type (remplacement facultatif)",
  "{0} content type": "Type de contenu de {0}",
  "Response mappings (optional)": "Correspondances de réponse (facultatives)",
  "JSON responses are required only when mappings are configured. Otherwise any successful 2xx response is accepted.":
    "Une réponse JSON est nécessaire uniquement si des correspondances sont configurées. Sinon, toute réponse réussie 2xx est acceptée.",
  "Required for POST, PUT, PATCH and DELETE. The receiving application must honor the backend’s Idempotency-Key.":
    "Requis pour POST, PUT, PATCH et DELETE. L’application destinataire doit respecter l’en-tête Idempotency-Key du serveur.",
  Name: "Nom",
  "{0} field {1} name": "{0} : nom du champ {1}",
  "Secret environment reference": "Référence d’environnement du secret",
  "Value or variable template": "Valeur ou variable",
  "{0} field {1} value": "{0} : valeur du champ {1}",
  "Value source": "Source de la valeur",
  "{0} field {1} source": "{0} : source du champ {1}",
  "Text / variable": "Texte / variable",
  "Secret reference": "Référence de secret",
  "Remove {0} field {1}": "Retirer le champ {1} de {0}",
  "Add field to {0}": "Ajouter un champ à {0}",
  "Repeat a name to send multiple values. Values are encoded by the backend.":
    "Répétez un nom pour envoyer plusieurs valeurs. Les valeurs sont encodées par le serveur.",
  "Enter a name for every request field.":
    "Saisissez un nom pour chaque champ de requête.",
  "Header names must be unique (case-insensitive).":
    "Les noms d’en-tête doivent être uniques (sans distinction de casse).",
  "Use a CONNECTOR_ environment reference, not the secret value.":
    "Utilisez une référence d’environnement CONNECTOR_, pas la valeur du secret.",
  value: "valeur",
  "JSON numbers must be finite.": "Les nombres JSON doivent être finis.",
  "{0}: request headers must be an object.":
    "{0} : les en-têtes doivent être un objet.",
  "{0}: too many request headers.": "{0} : trop d’en-têtes de requête.",
  "{0}: use unique, valid headers; transport headers are managed.":
    "{0} : utilisez des en-têtes uniques et valides ; les en-têtes de transport sont gérés par le serveur.",
  "{0}: header secrets must be CONNECTOR_ environment references.":
    "{0} : les secrets des en-têtes doivent être des références d’environnement CONNECTOR_.",
  "{0}: use safe header values and secret references for credentials.":
    "{0} : utilisez des valeurs d’en-tête sûres et des références de secret pour les identifiants.",
  "{0}: request parameters must be an object.":
    "{0} : les paramètres de requête doivent être un objet.",
  "{0}: request parameters exceed configuration limits.":
    "{0} : les paramètres de requête dépassent les limites de configuration.",
  "{0}: request parameters need names and bounded text values.":
    "{0} : les paramètres doivent avoir un nom et des valeurs texte de longueur limitée.",
  "{0}: undeclared request variable {{1}}.":
    "{0} : variable de requête non déclarée {{1}}.",
  "{0}: timeout must be greater than 0 and at most 10 seconds.":
    "{0} : le délai doit être supérieur à 0 et au plus égal à 10 secondes.",
  "{0}: unsupported authentication type.":
    "{0} : type d’authentification non pris en charge.",
  "{0}: authentication requires a secret environment reference.":
    "{0} : l’authentification nécessite une référence d’environnement du secret.",
  "{0}: username must be a secret environment reference.":
    "{0} : le nom d’utilisateur doit être une référence d’environnement de secret.",
  "{0}: basic authentication requires a username environment reference.":
    "{0} : l’authentification Basic nécessite une référence d’environnement du nom d’utilisateur.",
  "{0}: authentication location must be header or query.":
    "{0} : l’authentification doit être placée dans un en-tête ou un paramètre de requête.",
  "{0}: only API keys support query authentication.":
    "{0} : seules les clés API peuvent être placées dans les paramètres de requête.",
  "{0}: unsupported request body format.":
    "{0} : format du corps non pris en charge.",
  "{0}: JSON body exceeds configuration limits.":
    "{0} : le corps JSON dépasse les limites de configuration.",
  "{0}: JSON numbers must be finite.":
    "{0} : les nombres JSON doivent être finis.",
  "{0}: raw body must be text within configuration limits.":
    "{0} : le corps brut doit être du texte respectant les limites de configuration.",
  "{0}: content type must be a safe header value.":
    "{0} : le type de contenu doit être une valeur d’en-tête sûre.",
  "{0}: multipart requires text fields and an automatically generated content type.":
    "{0} : le format multipart nécessite des champs texte et un type de contenu généré automatiquement.",
  "{0}: multipart content type is generated with its boundary.":
    "{0} : le type de contenu multipart est généré avec son séparateur.",
  "{0}: mutating actions require idempotent delivery.":
    "{0} : les actions de modification nécessitent une livraison idempotente.",
  "Menu must be an object.": "Le menu doit être un objet.",
  "{0} must be text.": "{0} doit être du texte.",
  "Automatic return must be boolean.":
    "Le retour automatique doit être un booléen.",
  "Return label must be text of 1 to 256 characters.":
    "Le libellé du retour doit contenir de 1 à 256 caractères.",
  "Variables must be an object.": "Les variables doivent être un objet.",
  "Invalid variable ID: {0}.": "ID de variable invalide : {0}.",
  "Variable {0} must be text.": "La variable {0} doit être du texte.",
  "Nodes must be an object.": "Les nœuds doivent être un objet.",
  "Connectors must be an object.": "Les connecteurs doivent être un objet.",
  "Actions must be an object.": "Les actions doivent être un objet.",
  "{0}: select existing action IDs.":
    "{0} : sélectionnez des ID d’actions existantes.",
  "Session completion": "Fin de session",
  "Invalid connector ID: {0}.": "ID de connecteur invalide : {0}.",
  "{0}: invalid connector.": "{0} : connecteur invalide.",
  "{0}: friendly name must be text of at most 120 characters.":
    "{0} : le nom doit contenir au plus 120 caractères.",
  "{0}: use an HTTP(S) base URL without credentials, query or fragment.":
    "{0} : utilisez une URL HTTP(S) sans identifiants secrets, requête ni fragment.",
  "{0}: auth secret must be an environment reference, not a credential.":
    "{0} : le secret doit être une référence d’environnement, pas un identifiant secret.",
  "{0}: timeout must be positive.":
    "{0} : le délai d’attente doit être positif.",
  "Invalid action ID: {0}.": "ID d’action invalide : {0}.",
  "{0}: invalid action.": "{0} : action invalide.",
  "{0}: select an existing connector.":
    "{0} : sélectionnez un connecteur existant.",
  "{0}: unsupported HTTP method.": "{0} : méthode HTTP non prise en charge.",
  "{0}: path must start with one slash.":
    "{0} : le chemin doit commencer par une seule barre oblique.",
  "{0}: body must be a JSON object.": "{0} : le corps doit être un objet JSON.",
  "{0}: response mappings must be an object.":
    "{0} : les correspondances de réponse doivent être un objet.",
  "{0}: result variable {1} is not declared.":
    "{0} : la variable de résultat {1} n’est pas déclarée.",
  "{0}: {1} needs a JSON pointer.": "{0} : {1} nécessite un pointeur JSON.",
  "{0}: error destination must be an existing node or null.":
    "{0} : la destination d’erreur doit être un nœud existant ou null.",
  "{0}: non-GET actions require idempotent delivery.":
    "{0} : les actions autres que GET nécessitent une livraison idempotente.",
  "{0}: undeclared body variable {{1}}.":
    "{0} : variable du corps non déclarée {{1}}.",
  "Add at least one customer-defined node.":
    "Ajoutez au moins un nœud défini par le client.",
  "Entry node does not exist.": "Le nœud d’entrée n’existe pas.",
  "{0}: unknown variable {{1}}.": "{0} : variable inconnue {{1}}.",
  "Invalid-choice text": "Texte de choix invalide",
  "Closing text": "Texte de clôture",
  "Invalid node ID: {0}.": "ID de nœud invalide : {0}.",
  "{0}: invalid node.": "{0} : nœud invalide.",
  "{0} title": "{0} : titre",
  "{0} on enter": "{0} : à l’entrée",
  "{0} on end": "{0} : à la fin",
  "{0}: terminal flag must be boolean.":
    "{0} : l’indicateur terminal doit être un booléen.",
  "{0}: choices must be an array.": "{0} : les choix doivent être un tableau.",
  "{0}: terminal nodes cannot have choices.":
    "{0} : les nœuds terminaux ne peuvent pas avoir de choix.",
  "{0} choice {1}": "{0} : choix {1}",
  "{0}: invalid choice.": "{0} : choix invalide.",
  "{0} label": "{0} : libellé",
  "{0} actions": "{0} : actions",
  "{0}: input is required.": "{0} : une saisie est requise.",
  '{0}: duplicate input "{1}".': "{0} : saisie « {1} » dupliquée.",
  "{0}: enabled must be boolean.": "{0} : l’activation doit être un booléen.",
  "{0}: disabled choices must have a null target.":
    "{0} : les choix désactivés doivent avoir une cible null.",
  "{0}: enabled choices need an existing target.":
    "{0} : les choix activés nécessitent une cible existante.",
  "{0}: branches must be an array.":
    "{0} : les branches doivent être un tableau.",
  "{0}: invalid branch.": "{0} : branche invalide.",
  "{0}: branch variable must be declared.":
    "{0} : la variable de branche doit être déclarée.",
  "{0}: branch equality must be a JSON scalar.":
    "{0} : la comparaison de branche doit être une valeur JSON scalaire.",
  "{0}: branch destination must exist.":
    "{0} : la destination de branche doit exister.",
  "{0}: unreachable from entry.": "{0} : inaccessible depuis l’entrée.",
  "{0}: no path to a terminal node.":
    "{0} : aucun chemin vers un nœud terminal.",
  "Cannot reach the backend. Check its address and connection.":
    "Impossible de joindre le serveur. Vérifiez son adresse et la connexion.",
  "Backend returned invalid JSON.": "Le serveur a renvoyé un JSON invalide.",
  "Backend request failed (HTTP {0}).":
    "Échec de la requête serveur (HTTP {0}).",
  "Token rejected or expired. Sign out and sign in with a valid token.":
    "Jeton refusé ou expiré. Déconnectez-vous puis utilisez un jeton valide.",
  "Your role does not permit this action.":
    "Votre rôle n’autorise pas cette action.",
  "Insufficient AI credits. Ask your operator to fund your balance.":
    "Crédits IA insuffisants. Demandez à votre opérateur d’approvisionner votre solde.",
  "Version conflict. Reload the published menu, then review and reapply your changes.":
    "Conflit de version. Rechargez le menu publié puis vérifiez et réappliquez vos modifications.",
  "AI unavailable. The self-hosted model may not be running.":
    "IA indisponible. Le modèle auto-hébergé peut être arrêté.",
  "App conflict. The shortcode may already be assigned.":
    "Conflit d’application. Le code court est peut-être déjà attribué.",
  "Published drafts cannot be deleted.":
    "Les brouillons publiés ne peuvent pas être supprimés.",
  "Document upload could not reach the backend.":
    "Impossible de joindre le serveur pour ajouter le document.",
  "Document upload failed.": "Échec de l’ajout du document.",
  "Document download failed or retention has ended.":
    "Téléchargement impossible ou durée de conservation dépassée.",
  "An unexpected error occurred.": "Une erreur inattendue s’est produite.",
  "Business name": "Nom de l’entreprise",
  "Country (two-letter code)": "Pays (code à deux lettres)",
  "Registration number": "Numéro d’immatriculation",
  "Business address": "Adresse de l’entreprise",
  "Authorized representative": "Représentant autorisé",
  "Representative email": "E-mail du représentant",
  "Intended USSD service": "Service USSD prévu",
  "Not specified": "Non précisé",
  "SSO configuration is unavailable.": "La configuration SSO est indisponible.",
  "Invalid SSO configuration.": "Configuration SSO invalide.",
  "SSO is not configured.": "Le SSO n’est pas configuré.",
  "SSO sign-in did not complete.": "La connexion SSO n’a pas abouti.",
  "SSO state expired or did not match.":
    "L’état SSO a expiré ou ne correspond pas.",
  "SSO sign-in was rejected.": "La connexion SSO a été refusée.",
  "Welcome step": "Accueil",
  "Goodbye step": "Fin de session",
  "Templates create independent editable drafts. Configure your content, prices and API integrations before use. No real request or payment is sent when creating an app.":
    "Les modèles créent des brouillons indépendants et modifiables. Configurez vos textes, tarifs et intégrations API avant utilisation. Créer une application n'envoie aucune requête ni aucun paiement réel.",
  "Your working copy was restored. Save a draft to keep it permanently.":
    "Votre travail a été restauré. Enregistrez un brouillon pour le conserver durablement.",
  "Workspace reopened. Your saved apps and drafts are unchanged.":
    "Espace de travail rouvert. Vos applications et brouillons enregistrés sont inchangés.",
  "Browser recovery is unavailable. Save your draft before your session expires.":
    "La récupération dans ce navigateur est indisponible. Enregistrez votre brouillon avant l’expiration de la session.",
  "Use an HTTPS-enabled Sandbox to configure and test your API in Connections.":
    "Utilisez un Sandbox avec les tests HTTPS activés pour configurer et tester votre API dans Connexions.",
  "Version published": "Version publiée",
  "Draft deleted": "Brouillon supprimé",
  "App created": "Application créée",
  "App updated": "Application mise à jour",
  "Version restored": "Version restaurée",
  "Menu steps": "Étapes du menu",
  Steps: "Étapes",
  Checks: "Vérifications",
  Pass: "Réussi",
  "{0} to fix": "{0} à corriger",
  Step: "Étape",
  Type: "Type",
  Prompt: "Texte affiché",
  End: "Fin",
  Entry: "Départ",
  Configuration: "Configuration",
  Build: "Créer",
  Operate: "Exploiter",
  Details: "Détails",
  "Traffic, menu steps and recent changes for this app.":
    "Trafic, étapes du menu et changements récents de cette application.",
  "{0} configuration issue(s) to review":
    "{0} problème(s) de configuration à vérifier",
  Account: "Compte",
  "Account: workspace, language, sign out":
    "Compte : espace de travail, langue, déconnexion",
  "Jump to": "Aller à",
  "Jump to an app, page or menu step":
    "Aller à une application, une page ou une étape du menu",
  "Search apps, pages and menu steps…":
    "Rechercher des applications, pages et étapes…",
  Results: "Résultats",
  "No app, page or menu step matches “{0}”.":
    "Aucune application, page ou étape ne correspond à « {0} ».",
  "to move": "pour naviguer",
  "to open": "pour ouvrir",
  Pages: "Pages",
  Apps: "Applications",
  "Search…": "Rechercher…",
  Workspace: "Espace de travail",
  "Open an app to design and manage its USSD service.":
    "Ouvrez une application pour concevoir et gérer son service USSD.",
  "Search apps": "Rechercher des applications",
  "Workspace summary": "Résumé de l’espace de travail",
  "Production apps": "Applications de production",
  "Sandbox apps": "Applications Sandbox",
  "AI credits": "Crédits IA",
  Role: "Rôle",
  "{0} app": "{0} application",
  "{0} apps": "{0} applications",
  "Live version": "Version publiée",
  Availability: "Disponibilité",
  Updated: "Mise à jour",
  Open: "Ouvrir",
  "No app matches “{0}”.": "Aucune application ne correspond à « {0} ».",
  Proposal: "Proposition",
  "No proposal pending": "Aucune proposition en attente",
  "Describe a change to see the exact before-and-after values here. Nothing is applied until you review it.":
    "Décrivez une modification pour voir ici les valeurs exactes avant et après. Rien n’est appliqué avant votre vérification.",
  "Administration sections": "Sections d’administration",
  Workspaces: "Espaces de travail",
  "WhatsApp review": "Examen WhatsApp",
  Commercial: "Commercial",
  "Billing & credits": "Facturation et crédits",
  "{0} steps · no issues": "{0} étapes · aucun problème",
  "Change node type?": "Changer le type de nœud ?",
  "Current type": "Type actuel",
  "New type": "Nouveau type",
  "Discard unapplied changes?": "Abandonner les modifications non appliquées ?",
  "This step has edits you have not applied. Closing the editor discards them.":
    "Cette étape contient des modifications non appliquées. Fermer l’éditeur les abandonne.",
  "Keep editing": "Continuer la modification",
  "Discard changes": "Abandonner les modifications",
  Collect: "Collecte",
  API: "API",
  "Your apps and menus are safe. Try again in a moment.":
    "Vos applications et vos menus sont intacts. Réessayez dans un instant.",
  "Drop a Studio file here": "Déposez un fichier Studio ici",
  "Sandbox version {0} to a production draft":
    "Version Sandbox {0} vers un brouillon de production",
  "Sandbox v{0}": "Bac à sable v{0}",
  "Production draft": "Brouillon de production",
  "What is copied": "Ce qui est copié",
  to: "vers",
  Field: "Champ",
  Before: "Avant",
  After: "Après",
  "Authorize and send": "Autoriser et envoyer",
  "Draft published": "Brouillon publié",
  "App promoted": "Application promue",
  "Simulation requested": "Simulation demandée",
  "Simulation created": "Simulation créée",
  "Profile updated": "Profil mis à jour",
  "Integration configured": "Intégration configurée",
  "Onboarding submitted": "Dossier d’accès soumis",
  "Member invited": "Membre invité",
  "Member removed": "Membre retiré",
  "Member role changed": "Rôle du membre modifié",
  "Website chat configured": "Chat du site configuré",
  "Phone verification configured": "Vérification téléphonique configurée",
  "Workspace approval for Production. It is reused across apps and versions.":
    "Approbation de l’espace de travail pour la Production. Elle est réutilisée pour toutes les applications et versions.",
  Validate: "Valider",
  "Draft menu": "Menu du brouillon",
  "Canvas tools": "Outils du canevas",
  "Canvas routes": "Parcours du canevas",
  "Canvas panels": "Panneaux du canevas",
  "Selected step actions": "Actions de l’étape sélectionnée",
  "Selected route actions": "Actions du lien sélectionné",
  "Unsaved changes": "Modifications non enregistrées",
  "Design the steps customers see when they dial your shortcode.":
    "Concevez les étapes que vos clients voient en composant votre code court.",
  "{0} steps · {1} issues": "{0} étapes · {1} problèmes",
};
