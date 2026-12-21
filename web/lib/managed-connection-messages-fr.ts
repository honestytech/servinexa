export const managedConnectionFrench: Record<string, string> = {
  "Binding status is not verified here.":
    "L’état de la liaison n’est pas vérifié ici.",
  "Saves a pending revision without testing, executing or publishing. Activation requires separate approval.":
    "Enregistre une révision en attente sans test, exécution ni publication. L’activation nécessite une approbation distincte.",
  "Advanced field mappings": "Correspondances avancées des champs",
  "Registered binding details are unavailable; a native binding may still exist.":
    "Les détails de la liaison enregistrée sont indisponibles ; une liaison native peut néanmoins exister.",
  "No saved connection settings. Registered binding details may be unavailable, including for native bindings.":
    "Aucun paramètre de connexion enregistré. Les détails des liaisons peuvent être indisponibles, notamment pour les liaisons natives.",
  "Revision ID": "ID de révision",
  "Connection revision {0}": "Révision de connexion {0}",
  "Path, query and body values name contract input fields. Output names are contract output fields; output values are JSON pointers such as /data/result, or empty for the whole response. Each mapping allows up to 32 fields. Empty mappings send no fields.":
    "Les valeurs de chemin, de requête et de corps désignent les champs d’entrée du contrat. Les noms de sortie sont les champs de sortie du contrat ; les valeurs de sortie sont des pointeurs JSON tels que /data/result, ou restent vides pour la réponse entière. Chaque correspondance accepte au maximum 32 champs. Les correspondances vides n’envoient aucun champ.",
  "Managed connection": "Connexion gérée",
  "Connection settings require a connected workspace. Binding status is not verified here.":
    "Les paramètres de connexion nécessitent un espace connecté. L’état des liaisons n’est pas vérifié ici.",
  "Saving creates a pending revision only. It never tests, executes, publishes or activates this action. Activation requires separate protected approval. Binding status is not verified here.":
    "L’enregistrement crée uniquement une révision en attente. Il ne teste, n’exécute, ne publie et n’active jamais cette action. L’activation nécessite une approbation protégée distincte. L’état des liaisons n’est pas vérifié ici.",
  "Connection settings could not be loaded.":
    "Impossible de charger les paramètres de connexion.",
  "Connection could not be saved. Your edits are preserved.":
    "Impossible d’enregistrer la connexion. Vos modifications sont conservées.",
  "Loading or saving connection settings…":
    "Chargement ou enregistrement des paramètres de connexion…",
  "Discard changes and reload": "Abandonner les modifications et recharger",
  "Reload connection": "Recharger la connexion",
  "Connection settings are read-only. Developer permission is required.":
    "Les paramètres de connexion sont en lecture seule. L’autorisation Développeur est nécessaire.",
  "Active connection": "Connexion active",
  "Saved connection": "Connexion enregistrée",
  "Registered · not verified": "Enregistrée · non vérifiée",
  "Active configuration details": "Détails de la configuration active",
  "Pending activation": "En attente d’activation",
  "Connection settings": "Paramètres de connexion",
  "Connection name": "Nom de la connexion",
  "Base URL": "URL de base",
  "HTTP method": "Méthode HTTP",
  "Request path": "Chemin de la requête",
  "Timeout (seconds)": "Délai d’expiration (secondes)",
  "Authentication field name": "Nom du champ d’authentification",
  "Authentication location": "Emplacement de l’authentification",
  "Bearer token": "Jeton Bearer",
  "Basic authentication": "Authentification Basic",
  "API key": "Clé API",
  Header: "En-tête",
  Query: "Paramètre de requête",
  "Replacement secret": "Secret de remplacement",
  "Replacement username": "Nom d’utilisateur de remplacement",
  "Credentials are write-only and never returned. Blank fields retain supported stored credentials only; replace rejected values.":
    "Les identifiants sont accessibles uniquement en écriture et ne sont jamais renvoyés. Les champs vides conservent uniquement les identifiants compatibles déjà enregistrés ; remplacez les valeurs rejetées.",
  "Replacement secrets require at least 8 characters.":
    "Les secrets de remplacement nécessitent au moins 8 caractères.",
  "Basic credentials support well-formed UTF-8, including encoded CR/LF. These fields accept single-line values only; use the API for multiline credentials.":
    "Les identifiants Basic acceptent l’UTF-8 valide, y compris CR/LF encodés. Ces champs acceptent uniquement les valeurs sur une seule ligne ; utilisez l’API pour les identifiants multilignes.",
  "Multiline credential paste or drop blocked. These fields cannot preserve CR/LF; the existing value is unchanged.":
    "Collage ou dépôt d’identifiants multilignes bloqué. Ces champs ne peuvent pas conserver CR/LF ; la valeur existante reste inchangée.",
  "Use printable ASCII or tab only; other control characters and non-ASCII characters are not supported.":
    "Utilisez uniquement des caractères ASCII imprimables ou des tabulations ; les autres caractères de contrôle et les caractères non ASCII ne sont pas pris en charge.",
  "Basic usernames require at least 8 characters and cannot contain a colon (:).":
    "Les noms d’utilisateur Basic nécessitent au moins 8 caractères et ne peuvent pas contenir de deux-points (:).",
  "Secret stored": "Secret conservé",
  "No secret stored": "Aucun secret conservé",
  "Username stored": "Nom d’utilisateur conservé",
  "No username stored": "Aucun nom d’utilisateur conservé",
  "Save connection revision": "Enregistrer la révision de connexion",
  "Connection revision saved; pending activation.":
    "Révision de connexion enregistrée ; en attente d’activation.",
  "Recent connection revisions": "Révisions récentes de connexion",
  "Saved revision {0}": "Révision enregistrée {0}",
  "Revision {0} · {1} · {2}": "Révision {0} · {1} · {2}",
  "No saved revisions.": "Aucune révision enregistrée.",
  "Path field mappings": "Correspondances des champs de chemin",
  "Query field mappings": "Correspondances des paramètres de requête",
  "Body field mappings": "Correspondances des champs du corps",
  "Output field mappings": "Correspondances des champs de sortie",
  "Field name": "Nom du champ",
  "Mapped value": "Valeur associée",
  "Field name — {0}, row {1}": "Nom du champ — {0}, ligne {1}",
  "Mapped value — {0}, row {1}": "Valeur associée — {0}, ligne {1}",
  "Remove {0} field {1}": "Supprimer {0} : champ {1}",
  "Add {0} field": "Ajouter un champ : {0}",
  "Field mappings require unique, non-empty names and input values, with at most 32 fields per mapping.":
    "Les correspondances nécessitent des noms uniques non vides et des valeurs d’entrée non vides, avec au maximum 32 champs par correspondance.",
  "This connection changed elsewhere. Your edits are preserved. Discard and reload before saving again.":
    "Cette connexion a été modifiée ailleurs. Vos modifications sont conservées. Abandonnez-les et rechargez avant de réenregistrer.",
  "The registered binding changed. Your edits are preserved. Discard and reload before saving again.":
    "La liaison enregistrée a changé. Vos modifications sont conservées. Abandonnez-les et rechargez avant de réenregistrer.",
  "Save this action in the flow draft before configuring its connection.":
    "Enregistrez cette action dans le brouillon du flux avant de configurer sa connexion.",
  "This action ID and contract version already have different content. Create and save a new contract version before configuring its connection.":
    "Cet ID d’action et cette version du contrat correspondent déjà à un contenu différent. Créez et enregistrez une nouvelle version du contrat avant de configurer sa connexion.",
  "Provide the credentials required by this authentication method.":
    "Fournissez les identifiants requis par cette méthode d’authentification.",
  "Remove credentials from connection settings and field mappings. Enter credentials only in the write-only Replacement secret and Replacement username fields.":
    "Retirez les identifiants des paramètres de connexion et des correspondances de champs. Saisissez les identifiants uniquement dans les champs en écriture seule Secret de remplacement et Nom d’utilisateur de remplacement.",
  "Check the connection settings, field mappings and credentials. Replace any stored credentials that do not meet the requirements.":
    "Vérifiez les paramètres de connexion, les correspondances des champs et les identifiants. Remplacez les identifiants enregistrés qui ne respectent pas les exigences.",
  "The connection revision limit has been reached. Contact your operator.":
    "La limite de révisions de connexion est atteinte. Contactez votre opérateur.",
};
