import type { Language } from "./locale";

type PolicySection = {
  id: string;
  title: string;
  paragraphs: string[];
};
type Policy = {
  title: string;
  introduction: string;
  updatedLabel: string;
  contentsLabel: string;
  websiteLabel: string;
  contactLabel: string;
  sections: PolicySection[];
};

export const privacyContact = "admin@servinexa.com";
export const privacyUpdated = "2026-12-16";

export const privacyPolicy: Record<Language, Policy> = {
  en: {
    title: "Privacy Policy",
    introduction:
      "Servinexa LLC operates Servinexa at https://www.servinexa.com. This policy describes personal data handled through our website, Developer workspace and workflow services, including the servinexa-connect WhatsApp integration when enabled for a business.",
    updatedLabel: "Last updated: December 16, 2026",
    contentsLabel: "Privacy policy contents",
    websiteLabel: "Servinexa website",
    contactLabel: "Privacy and data deletion requests",
    sections: [
      {
        id: "our-role",
        title: "1. Our role",
        paragraphs: [
          "For our own operations, Servinexa LLC handles Developer account, authentication, workspace administration, commercial and service-security information to operate the platform and manage our relationship with business customers.",
          "When a business uses Servinexa to run a workflow or communicate with its customers, we process the information in that workflow on the business's behalf. The business determines its purposes, content, recipients and applicable permissions. Its own privacy notice also applies. A channel user does not need a Servinexa Developer account.",
          "This shared platform policy applies across customer workspaces; Servinexa does not issue a separate platform privacy policy for each business. Each business is responsible for a customer-facing notice describing its own service, data uses and required consent. Provider account authorization does not replace that notice or the permissions required to communicate with individuals.",
        ],
      },
      {
        id: "data-we-handle",
        title: "2. Information we handle",
        paragraphs: [
          "Account and service information includes identity and email information supplied through Google sign-in, workspace membership and permissions, authentication sessions, authored workflows, connection settings, secret references, publication and audit history, usage records and commercial records. Information entered into workflows or sent to customer-configured APIs depends on the business's configuration.",
          "Dedicated App Review access can use a Servinexa-managed reviewer username and password. Its authentication records include a password hash, opaque session identifiers, access-window and session expiry, revocation and login-rate-limit information. These credentials are supplied separately for restricted review access; the review sandbox does not grant access to customer workspaces or customer data.",
          "Website preferences include the selected language and display theme saved in browser storage or preference cookies. Signed-in sessions can use secure, HttpOnly session cookies. Technical requests also include network information such as an IP address; configured security controls can use it for rate limits. Visiting this policy does not require signing in.",
        ],
      },
      {
        id: "whatsapp-data",
        title: "3. WhatsApp business and messaging data",
        paragraphs: [
          "Where a WhatsApp connection is enabled, connection and routing records can include the WhatsApp Business Account identifier (WABA ID), business phone-number identifier and number, provider account references and connection credentials. Messaging records can include the sender's phone number or WhatsApp user identifier, message identifiers, text, interactive replies, message context and workflow state.",
          "We use this information to associate the connection with the correct business, receive and route messages, execute the business's approved workflow, send permitted replies, and track delivery or resolve failures. Delivery events can include provider message identifiers and sent, delivered, read or failed status. Message or workflow data can be stored in session and delivery records for processing, recovery and replay protection.",
          "Supported data depends on the enabled connection. The native Twilio WhatsApp path accepts bounded text, rejects media and does not provide template campaigns or broadcasts. The App Review tool sends configured templates but does not download or store attachment files. Connecting a WhatsApp account does not itself enable attachment processing, campaigns or broadcasts.",
          "Separately, when configured and explicitly confirmed by an authorized Servinexa operator or a reviewer granted restricted test access, the App Review test tool sends a configured template, optionally including text body parameters, through Meta's WhatsApp Cloud API to a verified test recipient. Meta receives the configured sender identifier, full recipient number, template name, language, any configured text parameters and technical request information. The reviewer sandbox uses explicitly configured synthetic message parameters. This tool does not activate customer messaging or receive attachments, inbound messages or delivery events. Test credentials, recipient settings and text parameters remain in protected server-side configuration. Limited latest-state actor, confirmation, timing, outcome and send-limit records support access control and duplicate prevention; the tool does not keep a message-history archive or provider response bodies. Meta acceptance is not confirmation of delivery.",
        ],
      },
      {
        id: "purposes",
        title: "4. Why information is used",
        paragraphs: [
          "We use platform information to authenticate users, enforce workspace permissions, save and publish workflows following authorized actions, maintain service and usage records, administer agreed commercial terms, investigate service problems and protect the platform.",
          "For business-controlled workflows, information is used to carry out the business's configured service, maintain conversation state and delivery records, and avoid duplicate or conflicting actions. Connecting an account, editing a workflow or saving a draft does not itself authorize a real provider call or publish a workflow.",
        ],
      },
      {
        id: "sharing",
        title: "5. Providers and other recipients",
        paragraphs: [
          "Google Cloud hosts the documented managed installation, including the application and PostgreSQL storage. Google also receives information needed for Google sign-in. These are separate hosting and authentication functions.",
          "Cloudflare Email Routing routes email addressed to servinexa.com to Servinexa's mailbox. Email service providers process correspondence for delivery and storage, including requests sent to our privacy contact.",
          "Meta processes WhatsApp account and messaging information through WhatsApp Business Platform when that connection is used. Twilio receives messaging information for a Twilio-backed WhatsApp connection; its optional phone-verification service receives the phone number and verification requests when configured. These provider paths are conditional, not a statement that all integrations are active.",
          "Optional customer email-code sign-in uses Resend to deliver an authentication email when enabled. Customer-configured API providers receive the inputs explicitly sent by the business's approved integrations. Those recipients depend on the connection rather than a universal provider list.",
          "When configured OpenAI-assisted authoring is requested, workflow content and instructions are sent to OpenAI to prepare a proposal for human review. This is not automatic publication and does not automatically send WhatsApp conversations to AI.",
          "Business customers receive information processed for their workflows through the platform's scoped access. Servinexa's authorized operators can access information within their administrative responsibilities. Providers' own policies govern their independent processing. The providers used for a particular workflow depend on its approved configuration; listing an optional provider here does not mean that integration is active.",
        ],
      },
      {
        id: "retention",
        title: "6. Retention and deletion limits",
        paragraphs: [
          "Retention is determined by the data's purpose, the account or connection lifecycle, configured expiry rules, unresolved operations and verified deletion requests. There is no single automatic deletion period for all personal data. Account and workspace records support the ongoing service; saved drafts remain until deleted, and immutable publication, audit, usage and commercial records can remain after an application is archived for traceability and reconciliation.",
          "Connection credentials, the configured App Review recipient and template parameters remain in protected configuration until an authorized operator rotates or removes them. Completion of their purpose or a verified deletion request calls for a review of those records and applicable copies. Minimal confirmation, outcome and replay-prevention records are kept separately to prevent an old or uncertain request from causing another message or action.",
          "Where explicitly configured, Runtime journal cleanup removes only eligible completed records under an approved retention age and hold checks. The guarded deletion procedure can remove eligible completed Studio previews, invocation and turn payloads, expired confirmations and associated simulation payloads. It does not erase channel/provider records, identity, verification, authored publications, audit, billing, connectors or protected test configuration. These categories require separate authorized handling. Partial removal is not full erasure.",
          "Permanent application offboarding archives and unpublishes the application and removes scoped stored credentials and certain associated verification or test records. It retains publication versions, audit, billing, usage and invocation or reconciliation evidence. Offboarding is not a complete personal-data erasure process.",
          "Backups are managed separately: expiry depends on an approved inventory, retention age, holds and recovery evidence, not merely disconnecting a connection. Controlled expiry checks the named copies and preserves a newer backup with restore evidence. Before an older restored environment returns to service, later deletion decisions must be reconciled. Minimal deletion decisions and compact permanent replay fences prevent erased histories or completed effects from being recreated. We do not represent this as automatic scheduled cleanup or deletion of copies held independently by Meta or another provider.",
          "Pending or uncertain actions, active recovery evidence and holds can prevent destructive cleanup. For a deletion request, we identify the affected records, explain any information retained and its actual reason, and distinguish supported removal from data that needs separate handling. We do not promise a universal deletion deadline or claim that all retained records are required by law.",
        ],
      },
      {
        id: "data-deletion",
        title: "7. Data Deletion Instructions",
        paragraphs: [
          "Email admin@servinexa.com to ask about your personal data or request deletion. Servinexa administration reviews requests manually, confirms the requester's authority, identifies the affected records and communicates the outcome, including any information retained and the reason. Do not send credentials, access tokens or identity documents with your initial request. Deletion is a reviewed request process, not a self-service account or WhatsApp-data erasure button.",
          "Supported removals are recorded under an opaque case reference and verified independently before an exact deletion plan is applied. The response distinguishes actual supported removals from retained or unsupported information. Preview cleanup does not erase WhatsApp/channel/provider records or protected test configuration; requests concerning those categories require separate authorized handling and must not be closed as fully erased merely because a preview was removed. Pending or uncertain actions, active recovery evidence and holds prevent destructive cleanup rather than triggering a retry.",
          "Authorized business administrators: your deletion request should identify your business and Servinexa workspace, the connected WhatsApp Business Account or business phone-number identifier, and whether you want the connection removed, specified stored data deleted, or both. Do not include an access token, password or entire conversation. We verify requests through the business's registered administrator before acting and clarify the scope where necessary.",
          "Individuals: contact the business you communicated with about the personal data it controls. You may also request help from Servinexa through the privacy email above. Identify the business, the phone number or other identifier you used, approximate dates and the data concerned, without sending unrelated messages or sensitive documents. We verify that the request concerns your own data and coordinate with the business where it controls that data.",
          "Disconnecting a WhatsApp account or deleting a stored credential is not the same as deleting stored messages, delivery records, publications, audit history or backups. It also does not delete copies held independently by the business, Meta or another provider. Separate provider-side actions can be necessary. We explain any data retained after an approved request, the reason and the applicable retention criteria in our response.",
        ],
      },
      {
        id: "security-and-locations",
        title: "8. Security and processing locations",
        paragraphs: [
          "The documented managed installation uses HTTPS, authenticated administrative access and server-side workspace permissions. These safeguards do not guarantee that any system is completely secure. Do not place credentials or unnecessary sensitive information in messages or workflows.",
          "The managed installation is hosted on Google Cloud in South Africa. Email, authentication, messaging, AI and customer-configured providers can process information in other countries under their own services and policies. Processing locations depend on the enabled service and customer configuration; this policy does not promise that every copy stays in one country. Contact us for information about the providers used for your service.",
        ],
      },
      {
        id: "policy-updates",
        title: "9. Questions and changes",
        paragraphs: [
          "Contact admin@servinexa.com with questions about this policy or requests concerning Servinexa's own account or operational data. Applicable privacy rights and any limits depend on the relevant jurisdiction and the business's role.",
          "We publish changes to this policy at https://www.servinexa.com/privacy and update the date above. Data deletion instructions remain at https://www.servinexa.com/privacy#data-deletion. Please review the policy when using a new or changed service.",
        ],
      },
    ],
  },
  fr: {
    title: "Politique de confidentialité",
    introduction:
      "Servinexa LLC exploite Servinexa à l’adresse https://www.servinexa.com. Cette politique décrit les données personnelles traitées par notre site, l’espace Développeur et nos services de workflows, y compris l’intégration WhatsApp servinexa-connect lorsqu’elle est activée pour une entreprise.",
    updatedLabel: "Dernière mise à jour : 16 décembre 2026",
    contentsLabel: "Sommaire de la politique de confidentialité",
    websiteLabel: "Site de Servinexa",
    contactLabel: "Demandes de confidentialité et de suppression des données",
    sections: [
      {
        id: "our-role",
        title: "1. Notre rôle",
        paragraphs: [
          "Pour ses propres activités, Servinexa LLC traite les informations des comptes Développeur, d’authentification, d’administration des espaces, commerciales et de sécurité afin d’exploiter la plateforme et de gérer sa relation avec les entreprises clientes.",
          "Lorsqu’une entreprise utilise Servinexa pour exécuter un workflow ou communiquer avec ses clients, nous traitons les informations de ce workflow pour son compte. L’entreprise détermine ses finalités, contenus, destinataires et autorisations applicables. Sa propre politique de confidentialité s’applique également. Un utilisateur de canal n’a pas besoin d’un compte Développeur Servinexa.",
          "Cette politique commune à la plateforme s’applique aux espaces clients ; Servinexa ne publie pas de politique de confidentialité distincte pour chaque entreprise. Chaque entreprise est responsable d’une notice destinée à ses clients décrivant son propre service, ses utilisations des données et le consentement requis. L’autorisation d’un compte fournisseur ne remplace ni cette notice ni les permissions nécessaires pour communiquer avec les personnes.",
        ],
      },
      {
        id: "data-we-handle",
        title: "2. Informations traitées",
        paragraphs: [
          "Les informations de compte et de service comprennent l’identité et l’adresse e-mail fournies par la connexion Google, les appartenances et permissions dans l’espace, les sessions d’authentification, les workflows créés, les paramètres de connexion, les références de secrets, l’historique des publications et d’audit, les relevés d’utilisation et commerciaux. Les informations saisies dans les workflows ou envoyées aux API configurées par le client dépendent des choix de l’entreprise.",
          "L’accès dédié à l’examen Meta peut utiliser un nom d’utilisateur et un mot de passe gérés par Servinexa. Les enregistrements d’authentification comprennent une empreinte du mot de passe, des identifiants de session opaques, la période d’accès, l’expiration des sessions, les révocations et les informations de limitation des connexions. Ces identifiants sont fournis séparément pour un accès d’examen limité ; cet espace de test ne donne accès ni aux espaces clients ni à leurs données.",
          "Les préférences du site comprennent la langue et le thème enregistrés dans le stockage du navigateur ou des cookies de préférence. Les sessions connectées peuvent utiliser des cookies sécurisés HttpOnly. Les requêtes techniques comprennent aussi des informations réseau comme une adresse IP ; les contrôles de sécurité configurés peuvent l’utiliser pour limiter les requêtes. Cette politique est accessible sans connexion.",
        ],
      },
      {
        id: "whatsapp-data",
        title: "3. Données WhatsApp professionnelles et de messagerie",
        paragraphs: [
          "Lorsqu’une connexion WhatsApp est activée, les enregistrements de connexion et de routage peuvent comprendre l’identifiant du compte WhatsApp Business (WABA ID), l’identifiant et le numéro de téléphone professionnel, les références de compte fournisseur et les identifiants secrets de connexion. Les enregistrements de messagerie peuvent comprendre le numéro de l’expéditeur ou son identifiant WhatsApp, les identifiants des messages, le texte, les réponses interactives, le contexte et l’état du workflow.",
          "Ces informations servent à associer la connexion à la bonne entreprise, recevoir et acheminer les messages, exécuter le workflow approuvé, envoyer les réponses autorisées et suivre les livraisons ou résoudre les échecs. Les événements peuvent comprendre les identifiants de message fournisseur et les états envoyé, livré, lu ou échoué. Les données de message ou de workflow peuvent être conservées dans les sessions et enregistrements de livraison pour le traitement, la reprise et la protection contre les répétitions.",
          "Les données prises en charge dépendent de la connexion activée. Le parcours WhatsApp Twilio natif accepte du texte de taille limitée, refuse les médias et ne propose ni campagnes par modèle ni diffusion en masse. L’outil pour l’examen Meta envoie des modèles configurés mais ne télécharge ni ne conserve de pièces jointes. Connecter un compte WhatsApp n’active pas à lui seul les pièces jointes, campagnes ou diffusions en masse.",
          "Séparément, lorsqu’il est configuré et explicitement confirmé par un opérateur Servinexa autorisé ou un examinateur disposant d’un accès de test limité, l’outil de test pour l’examen Meta envoie un modèle configuré, avec éventuellement des paramètres de texte dans le corps, via l’API WhatsApp Cloud de Meta à un destinataire de test vérifié. Meta reçoit l’identifiant d’expéditeur configuré, le numéro complet du destinataire, le nom du modèle, la langue, les éventuels paramètres de texte configurés et les informations techniques de la requête. L’espace d’examen utilise des paramètres de message synthétiques explicitement configurés. Cet outil n’active pas la messagerie client et ne reçoit ni pièces jointes, ni messages entrants, ni événements de livraison. Les identifiants secrets, paramètres du destinataire et textes configurés restent dans une configuration serveur protégée. Des enregistrements limités au dernier état de l’acteur, de la confirmation, des dates, du résultat et des limites d’envoi servent au contrôle d’accès et à la prévention des doublons ; l’outil ne conserve ni archive des messages ni corps de réponse fournisseur. L’acceptation par Meta ne confirme pas la livraison.",
        ],
      },
      {
        id: "purposes",
        title: "4. Finalités du traitement",
        paragraphs: [
          "Nous utilisons les informations de plateforme pour authentifier les utilisateurs, appliquer les permissions, enregistrer et publier les workflows sur action autorisée, tenir les relevés de service et d’utilisation, administrer les conditions commerciales convenues, examiner les problèmes et protéger la plateforme.",
          "Pour les workflows contrôlés par l’entreprise, les informations servent à fournir le service configuré, maintenir l’état des échanges et les relevés de livraison, et éviter les actions en double ou contradictoires. Connecter un compte, modifier un workflow ou enregistrer un brouillon n’autorise pas à lui seul un appel fournisseur réel ni une publication.",
        ],
      },
      {
        id: "sharing",
        title: "5. Prestataires et autres destinataires",
        paragraphs: [
          "Google Cloud héberge l’installation gérée documentée, y compris l’application et le stockage PostgreSQL. Google reçoit aussi les informations nécessaires à la connexion Google. L’hébergement et l’authentification sont des fonctions distinctes.",
          "Cloudflare Email Routing achemine les e-mails adressés à servinexa.com vers la boîte de Servinexa. Les prestataires de messagerie traitent la correspondance pour sa livraison et sa conservation, y compris les demandes adressées à notre contact de confidentialité.",
          "Meta traite les informations de compte et de messagerie WhatsApp via WhatsApp Business Platform lorsque cette connexion est utilisée. Twilio reçoit les informations de messagerie pour une connexion WhatsApp reposant sur Twilio ; son service facultatif de vérification téléphonique reçoit le numéro et les demandes de vérification lorsqu’il est configuré. Ces parcours sont conditionnels et ne signifient pas que toutes les intégrations sont actives.",
          "La connexion client facultative par code e-mail utilise Resend pour envoyer un e-mail d’authentification lorsqu’elle est activée. Les fournisseurs d’API configurés par le client reçoivent les entrées explicitement envoyées par les intégrations approuvées de l’entreprise. Les destinataires dépendent de la connexion, et non d’une liste universelle.",
          "Lorsque l’assistance de création OpenAI est configurée et demandée, le contenu du workflow et les instructions sont envoyés à OpenAI pour préparer une proposition soumise à une vérification humaine. Cela ne publie rien automatiquement et n’envoie pas automatiquement les conversations WhatsApp à l’IA.",
          "Les entreprises clientes accèdent aux informations traitées pour leurs workflows selon les permissions de la plateforme. Les opérateurs autorisés de Servinexa peuvent accéder aux informations dans le cadre de leurs responsabilités administratives. Les politiques des prestataires régissent leurs traitements indépendants. Les prestataires utilisés dépendent de la configuration approuvée ; citer une intégration facultative ne signifie pas qu’elle est active.",
        ],
      },
      {
        id: "retention",
        title: "6. Conservation et limites de suppression",
        paragraphs: [
          "La conservation dépend de la finalité des données, du cycle de vie du compte ou de la connexion, des règles d’expiration configurées, des opérations non résolues et des demandes de suppression vérifiées. Il n’existe pas de délai unique de suppression automatique. Les données de compte et d’espace servent au service en cours ; les brouillons restent jusqu’à leur suppression, et les publications immuables, audits, relevés d’utilisation et commerciaux peuvent subsister après l’archivage pour la traçabilité et le rapprochement.",
          "Les identifiants secrets de connexion, le destinataire de l’outil d’examen Meta et les paramètres des modèles restent dans une configuration protégée jusqu’à leur rotation ou retrait par un opérateur autorisé. La fin de leur finalité ou une demande vérifiée entraîne l’examen de ces données et des copies concernées. Des enregistrements minimaux de confirmation, de résultat et de prévention des répétitions sont conservés séparément pour empêcher une ancienne demande ou une demande incertaine de provoquer un nouvel envoi ou une nouvelle action.",
          "Lorsqu’il est explicitement configuré, le nettoyage du journal Runtime ne retire que les enregistrements terminés admissibles selon une ancienneté approuvée et après contrôle des suspensions. La procédure encadrée peut supprimer les aperçus Studio terminés admissibles, contenus d’invocation et de tours, confirmations expirées et simulations associées. Elle ne supprime pas les données de canal, fournisseur, identité, vérification, publications, audit, facturation, connecteurs ou configuration protégée des tests. Ces catégories exigent un traitement autorisé distinct. Une suppression partielle n’est pas un effacement intégral.",
          "La fermeture définitive d’une application l’archive, retire sa publication et supprime ses identifiants secrets stockés ainsi que certains enregistrements de vérification ou de test associés. Les versions publiées, l’audit, la facturation, l’utilisation et les preuves d’invocation ou de rapprochement sont conservés. Cette fermeture n’est pas une procédure complète d’effacement des données personnelles.",
          "Les sauvegardes sont gérées séparément : leur expiration dépend d’un inventaire, d’une ancienneté, de suspensions et de preuves de reprise approuvés, et non de la simple déconnexion. L’expiration contrôlée vérifie les copies désignées et préserve une sauvegarde plus récente avec preuve de restauration. Avant la remise en service d’une ancienne restauration, les décisions ultérieures de suppression doivent être rapprochées. Des décisions minimales et des verrous compacts permanents empêchent de recréer les historiques effacés ou de répéter des effets terminés. Il ne s’agit ni d’un nettoyage automatique planifié ni d’une suppression des copies indépendantes détenues par Meta ou un autre prestataire.",
          "Les actions en attente ou incertaines, les preuves de reprise actives et les suspensions peuvent empêcher le nettoyage destructif. Pour chaque demande, nous identifions les données concernées, expliquons celles qui restent et leur motif réel, et distinguons les suppressions prises en charge des catégories exigeant un traitement distinct. Nous ne promettons aucun délai universel et n’affirmons pas que toutes les données conservées le sont par obligation légale.",
        ],
      },
      {
        id: "data-deletion",
        title: "7. Instructions de suppression des données",
        paragraphs: [
          "Écrivez à admin@servinexa.com au sujet de vos données personnelles ou pour demander leur suppression. L’administration de Servinexa examine les demandes manuellement, confirme l’autorité du demandeur, identifie les données concernées et communique le résultat, y compris les données conservées et leur motif. N’envoyez ni identifiants secrets, ni jetons d’accès, ni pièces d’identité dans votre demande initiale. La suppression passe par une demande examinée, pas par un bouton d’effacement en libre-service des comptes ou données WhatsApp.",
          "Les suppressions prises en charge sont enregistrées sous une référence opaque et vérifiées indépendamment avant l’application d’un plan précis. La réponse distingue les suppressions réelles des informations conservées ou non prises en charge. Le nettoyage des aperçus ne supprime ni les données WhatsApp, de canal ou de fournisseur ni la configuration protégée des tests ; ces catégories exigent un traitement autorisé distinct et leur demande ne doit pas être clôturée comme intégralement effacée du seul fait qu’un aperçu a été supprimé. Les actions en attente ou incertaines, les preuves de reprise actives et les suspensions empêchent le nettoyage destructif au lieu de déclencher une nouvelle tentative.",
          "Administrateurs d’entreprise autorisés : votre demande doit identifier l’entreprise et l’espace Servinexa, l’identifiant du compte WhatsApp Business ou du numéro professionnel, et préciser si vous souhaitez retirer la connexion, supprimer certaines données stockées ou les deux. N’incluez ni jeton d’accès, ni mot de passe, ni conversation entière. Nous vérifions les demandes auprès de l’administrateur enregistré de l’entreprise avant d’agir et précisons leur portée si nécessaire.",
          "Particuliers : contactez l’entreprise avec laquelle vous avez échangé au sujet des données qu’elle contrôle. Vous pouvez aussi demander l’aide de Servinexa à l’adresse de confidentialité ci-dessus. Indiquez l’entreprise, le numéro ou autre identifiant utilisé, les dates approximatives et les données concernées, sans transmettre de messages sans rapport ni de documents sensibles. Nous vérifions que la demande concerne vos propres données et nous coordonnons avec l’entreprise lorsqu’elle les contrôle.",
          "Déconnecter un compte WhatsApp ou supprimer un identifiant secret stocké ne supprime pas les messages, relevés de livraison, publications, historiques d’audit ou sauvegardes. Cela ne supprime pas non plus les copies indépendantes de l’entreprise, de Meta ou d’un autre prestataire. Des actions distinctes chez ces prestataires peuvent être nécessaires. Notre réponse explique les données conservées après une demande approuvée, leur motif et les critères applicables.",
        ],
      },
      {
        id: "security-and-locations",
        title: "8. Sécurité et lieux de traitement",
        paragraphs: [
          "L’installation gérée documentée utilise HTTPS, des accès administratifs authentifiés et des permissions d’espace appliquées côté serveur. Ces protections ne garantissent pas une sécurité absolue. N’insérez pas d’identifiants secrets ni de données sensibles inutiles dans les messages ou workflows.",
          "L’installation gérée est hébergée sur Google Cloud en Afrique du Sud. Les prestataires de messagerie, d’authentification, de WhatsApp, d’IA et d’API configurées peuvent traiter les informations dans d’autres pays selon leurs services et politiques. Les lieux dépendent du service activé et de la configuration du client ; cette politique ne garantit pas que toutes les copies restent dans un seul pays. Contactez-nous pour connaître les prestataires utilisés pour votre service.",
        ],
      },
      {
        id: "policy-updates",
        title: "9. Questions et modifications",
        paragraphs: [
          "Contactez admin@servinexa.com pour toute question sur cette politique ou demande concernant les données de compte ou d’exploitation propres à Servinexa. Les droits applicables et leurs limites dépendent de la juridiction concernée et du rôle de l’entreprise.",
          "Nous publions les modifications à l’adresse https://www.servinexa.com/privacy et actualisons la date ci-dessus. Les instructions de suppression restent à l’adresse https://www.servinexa.com/privacy#data-deletion. Consultez la politique lors de l’utilisation d’un service nouveau ou modifié.",
        ],
      },
    ],
  },
};
