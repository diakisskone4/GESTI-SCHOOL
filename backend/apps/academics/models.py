import uuid

from django.conf import settings
from django.db import models

from apps.core.models import TimeStampedModel


class TypeEvaluation(TimeStampedModel):
    """Type d'évaluation pondéré (devoir, composition, interrogation...)."""
    etablissement = models.ForeignKey("core.Etablissement", on_delete=models.CASCADE, related_name="types_evaluation")
    nom = models.CharField(max_length=60)
    ponderation = models.DecimalField(max_digits=4, decimal_places=2, default=1, help_text="Poids relatif dans la moyenne de la matière")
    ordre = models.PositiveSmallIntegerField(default=0, help_text="Ordre d'affichage des colonnes dans le carnet de notes")

    class Meta:
        unique_together = ("etablissement", "nom")
        ordering = ["ordre", "nom"]

    def __str__(self):
        return self.nom


class Evaluation(TimeStampedModel):
    """Une évaluation donnée à une classe (ex: « Interrogation 2 » de maths du 1er trimestre).
    Elle regroupe les notes de tous les élèves : c'est une colonne du carnet de notes."""
    classe = models.ForeignKey("core.Classe", on_delete=models.CASCADE, related_name="evaluations")
    matiere = models.ForeignKey("core.Matiere", on_delete=models.CASCADE, related_name="evaluations")
    periode = models.ForeignKey("core.Periode", on_delete=models.CASCADE, related_name="evaluations")
    type_evaluation = models.ForeignKey(TypeEvaluation, on_delete=models.PROTECT, related_name="evaluations")
    libelle = models.CharField(max_length=100)
    date_evaluation = models.DateField(null=True, blank=True)
    bareme = models.DecimalField(max_digits=5, decimal_places=2, default=20)
    enseignant = models.ForeignKey("staff.Enseignant", on_delete=models.SET_NULL, null=True, blank=True, related_name="evaluations")

    class Meta:
        ordering = ["type_evaluation__ordre", "date_evaluation", "created_at"]
        verbose_name = "Évaluation"
        verbose_name_plural = "Évaluations"

    def __str__(self):
        return f"{self.libelle} - {self.matiere} - {self.classe}"


class Note(TimeStampedModel):
    """Note d'un élève dans une matière, pour une évaluation et une période données."""
    inscription = models.ForeignKey("students.Inscription", on_delete=models.CASCADE, related_name="notes")
    evaluation = models.ForeignKey(Evaluation, on_delete=models.CASCADE, null=True, blank=True, related_name="notes")
    matiere = models.ForeignKey("core.Matiere", on_delete=models.CASCADE, related_name="notes")
    periode = models.ForeignKey("core.Periode", on_delete=models.CASCADE, related_name="notes")
    type_evaluation = models.ForeignKey(TypeEvaluation, on_delete=models.SET_NULL, null=True, blank=True, related_name="notes")
    enseignant = models.ForeignKey("staff.Enseignant", on_delete=models.SET_NULL, null=True, blank=True, related_name="notes_saisies")
    valeur = models.DecimalField(max_digits=5, decimal_places=2)
    bareme = models.DecimalField(max_digits=5, decimal_places=2, default=20)
    date_evaluation = models.DateField(null=True, blank=True)
    observation = models.CharField(max_length=255, blank=True)

    class Meta:
        ordering = ["-periode", "matiere"]
        verbose_name = "Note"
        verbose_name_plural = "Notes"
        constraints = [
            models.UniqueConstraint(
                fields=["evaluation", "inscription"], condition=models.Q(evaluation__isnull=False),
                name="note_unique_par_evaluation",
            ),
        ]

    def __str__(self):
        return f"{self.inscription.eleve} - {self.matiere} - {self.valeur}/{self.bareme}"

    @property
    def valeur_sur_20(self):
        if self.bareme and self.bareme != 20:
            return round(float(self.valeur) * 20 / float(self.bareme), 2)
        return float(self.valeur)


class MoyenneMatiere(TimeStampedModel):
    """Moyenne calculée d'un élève dans une matière pour une période (cache calculé)."""
    inscription = models.ForeignKey("students.Inscription", on_delete=models.CASCADE, related_name="moyennes_matieres")
    matiere = models.ForeignKey("core.Matiere", on_delete=models.CASCADE, related_name="moyennes")
    periode = models.ForeignKey("core.Periode", on_delete=models.CASCADE, related_name="moyennes_matieres")
    coefficient = models.DecimalField(max_digits=4, decimal_places=1, default=1)
    moyenne = models.DecimalField(max_digits=5, decimal_places=2)
    rang = models.PositiveIntegerField(null=True, blank=True)
    appreciation = models.CharField(max_length=100, blank=True)

    class Meta:
        unique_together = ("inscription", "matiere", "periode")
        verbose_name = "Moyenne par matière"
        verbose_name_plural = "Moyennes par matière"

    def __str__(self):
        return f"{self.inscription.eleve} - {self.matiere} - {self.moyenne}"


class Bulletin(TimeStampedModel):
    """Bulletin scolaire consolidé pour un élève et une période (format A5)."""
    inscription = models.ForeignKey("students.Inscription", on_delete=models.CASCADE, related_name="bulletins")
    periode = models.ForeignKey("core.Periode", on_delete=models.CASCADE, related_name="bulletins")
    moyenne_generale = models.DecimalField(max_digits=5, decimal_places=2, null=True, blank=True)
    rang = models.PositiveIntegerField(null=True, blank=True)
    effectif_classe = models.PositiveIntegerField(null=True, blank=True)
    appreciation_conseil = models.CharField(max_length=255, blank=True)
    mention = models.CharField(max_length=50, blank=True)
    fichier_pdf = models.FileField(upload_to="academique/bulletins/", blank=True, null=True)
    genere_le = models.DateTimeField(null=True, blank=True)
    valide = models.BooleanField(default=False)

    class Meta:
        unique_together = ("inscription", "periode")
        verbose_name = "Bulletin"
        verbose_name_plural = "Bulletins"

    def __str__(self):
        return f"Bulletin {self.inscription.eleve} - {self.periode}"


class TableauHonneur(TimeStampedModel):
    """Élève figurant au tableau d'honneur/excellence pour une période."""
    NIVEAU_CHOICES = [("honneur", "Tableau d'honneur"), ("excellence", "Tableau d'excellence")]

    inscription = models.ForeignKey("students.Inscription", on_delete=models.CASCADE, related_name="tableaux_honneur")
    periode = models.ForeignKey("core.Periode", on_delete=models.CASCADE, related_name="tableaux_honneur")
    niveau = models.CharField(max_length=12, choices=NIVEAU_CHOICES, default="honneur")
    moyenne = models.DecimalField(max_digits=5, decimal_places=2)
    rang_classe = models.PositiveIntegerField()

    class Meta:
        unique_together = ("inscription", "periode")
        verbose_name = "Tableau d'honneur/excellence"
        verbose_name_plural = "Tableaux d'honneur/excellence"

    def __str__(self):
        return f"{self.inscription.eleve} - {self.get_niveau_display()} ({self.periode})"


class Examen(TimeStampedModel):
    """Planification d'un examen : date, salle, surveillants."""
    STATUT_CHOICES = [("planifie", "Planifié"), ("en_cours", "En cours"), ("termine", "Terminé"), ("annule", "Annulé")]

    etablissement = models.ForeignKey("core.Etablissement", on_delete=models.CASCADE, related_name="examens")
    nom = models.CharField(max_length=150)
    classe = models.ForeignKey("core.Classe", on_delete=models.CASCADE, related_name="examens")
    matiere = models.ForeignKey("core.Matiere", on_delete=models.CASCADE, related_name="examens")
    periode = models.ForeignKey("core.Periode", on_delete=models.CASCADE, related_name="examens")
    date_examen = models.DateField()
    heure_debut = models.TimeField()
    heure_fin = models.TimeField()
    salle = models.CharField(max_length=50, blank=True)
    surveillants = models.ManyToManyField("staff.Enseignant", related_name="examens_surveilles", blank=True)
    statut = models.CharField(max_length=15, choices=STATUT_CHOICES, default="planifie")

    class Meta:
        ordering = ["date_examen", "heure_debut"]
        verbose_name = "Examen"
        verbose_name_plural = "Examens"

    def __str__(self):
        return f"{self.nom} - {self.classe} ({self.date_examen})"


class DecisionPassage(TimeStampedModel):
    """Décision de fin d'année d'un élève : passage en classe supérieure, redoublement ou fin de cycle.

    Calculée automatiquement à partir de la moyenne annuelle (moyenne des périodes) dès que les bulletins de la
    dernière période sont calculés ; la direction peut la modifier (décision du conseil de classe), elle n'est alors
    plus recalculée. Voir apps/academics/passages.py.
    """
    DECISION_CHOICES = [
        ("admis", "Admis(e) en classe supérieure"),
        ("redouble", "Redouble"),
        ("fin_cycle", "Fin de cycle"),
    ]

    inscription = models.OneToOneField("students.Inscription", on_delete=models.CASCADE, related_name="decision_passage")
    moyenne_annuelle = models.DecimalField(max_digits=5, decimal_places=2)
    rang_annuel = models.PositiveIntegerField(null=True, blank=True)
    nb_periodes = models.PositiveSmallIntegerField(default=0, help_text="Nombre de périodes prises en compte")
    decision = models.CharField(max_length=10, choices=DECISION_CHOICES)
    niveau_suivant = models.CharField(max_length=100, blank=True, help_text="Niveau visé l'année suivante (affiché sur le bulletin)")
    manuelle = models.BooleanField(default=False, help_text="Décision fixée par la direction (non recalculée)")
    motif = models.CharField(max_length=255, blank=True)
    inscription_suivante = models.OneToOneField(
        "students.Inscription", on_delete=models.SET_NULL, null=True, blank=True, related_name="decision_origine",
        help_text="Inscription créée dans l'année suivante lors du transfert",
    )

    class Meta:
        verbose_name = "Décision de passage"
        verbose_name_plural = "Décisions de passage"

    def __str__(self):
        return f"{self.inscription.eleve} — {self.get_decision_display()} ({self.moyenne_annuelle})"

    @property
    def est_admis(self):
        return self.decision in ("admis", "fin_cycle")


class SujetEvaluation(TimeStampedModel):
    """Sujet d'une épreuve (devoir, composition, examen trimestriel...) préparé par un enseignant.

    Le sujet est écrit dans l'application (texte) ou déposé (PDF ou photo). Il est mis en page en A4 avec
    l'en-tête de l'établissement (apps/academics/sujets.py), puis imprimé par l'administration ou le
    surveillant une fois envoyé. Les élèves et les parents n'y ont jamais accès.
    Le fichier déposé est gardé en base de données : l'hébergement n'a pas de disque permanent.
    """
    TYPE_CHOICES = [
        ("interrogation", "Interrogation"),
        ("devoir", "Devoir"),
        ("composition", "Composition"),
        ("examen", "Examen trimestriel"),
    ]
    STATUT_CHOICES = [
        ("brouillon", "Brouillon"),
        ("envoye", "Envoyé à l'administration"),
        ("imprime", "Imprimé"),
    ]

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    etablissement = models.ForeignKey("core.Etablissement", on_delete=models.CASCADE, related_name="sujets_evaluation")
    classe = models.ForeignKey("core.Classe", on_delete=models.CASCADE, related_name="sujets_evaluation")
    matiere = models.ForeignKey("core.Matiere", on_delete=models.CASCADE, related_name="sujets_evaluation")
    periode = models.ForeignKey("core.Periode", on_delete=models.SET_NULL, null=True, blank=True, related_name="sujets_evaluation")
    enseignant = models.ForeignKey("staff.Enseignant", on_delete=models.SET_NULL, null=True, blank=True, related_name="sujets_evaluation")
    auteur = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True, related_name="+")
    type_sujet = models.CharField(max_length=15, choices=TYPE_CHOICES, default="devoir")
    titre = models.CharField(max_length=200, blank=True, help_text="Facultatif : remplace le titre composé du type et de la période")
    date_epreuve = models.DateField(null=True, blank=True)
    duree = models.CharField(max_length=40, blank=True, help_text="Ex : 2 heures")
    consignes = models.TextField(blank=True)
    contenu = models.TextField(blank=True, help_text="Sujet écrit dans l'application ; une ligne commençant par # devient un titre")
    fichier_contenu = models.BinaryField(null=True, blank=True)
    fichier_nom = models.CharField(max_length=255, blank=True)
    fichier_type = models.CharField(max_length=60, blank=True)
    statut = models.CharField(max_length=10, choices=STATUT_CHOICES, default="brouillon")
    envoye_le = models.DateTimeField(null=True, blank=True)
    imprime_le = models.DateTimeField(null=True, blank=True)
    imprime_par = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True, related_name="+")

    class Meta:
        ordering = ["-created_at"]
        verbose_name = "Sujet d'évaluation"
        verbose_name_plural = "Sujets d'évaluation"

    def __str__(self):
        return f"{self.intitule} — {self.matiere} — {self.classe}"

    @property
    def intitule(self):
        """« Composition du 1er trimestre », ou le titre choisi par l'enseignant."""
        if self.titre:
            return self.titre
        texte = self.get_type_sujet_display()
        if self.periode_id:
            texte += f" — {self.periode.libelle}"
        return texte
