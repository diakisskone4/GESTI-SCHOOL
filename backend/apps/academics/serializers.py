from rest_framework import serializers

from apps.academics.models import (
    Bulletin, Evaluation, Examen, MoyenneMatiere, Note, SujetEvaluation, TableauHonneur, TypeEvaluation,
)


class TypeEvaluationSerializer(serializers.ModelSerializer):
    class Meta:
        model = TypeEvaluation
        fields = "__all__"


class EvaluationSerializer(serializers.ModelSerializer):
    type_nom = serializers.CharField(source="type_evaluation.nom", read_only=True)
    ponderation = serializers.DecimalField(source="type_evaluation.ponderation", max_digits=4, decimal_places=2, read_only=True)
    matiere_nom = serializers.CharField(source="matiere.nom", read_only=True)
    nb_notes = serializers.IntegerField(source="notes.count", read_only=True)

    class Meta:
        model = Evaluation
        fields = "__all__"
        read_only_fields = ["enseignant"]

    def validate(self, attrs):
        classe = attrs.get("classe") or self.instance.classe
        periode = attrs.get("periode") or self.instance.periode
        type_eval = attrs.get("type_evaluation") or self.instance.type_evaluation
        if periode.annee_scolaire_id != classe.annee_scolaire_id:
            raise serializers.ValidationError({"periode": "Cette période n'appartient pas à l'année scolaire de la classe."})
        if type_eval.etablissement_id != classe.etablissement_id:
            raise serializers.ValidationError({"type_evaluation": "Ce type d'évaluation appartient à un autre établissement."})
        bareme = attrs.get("bareme")
        if bareme is not None and bareme <= 0:
            raise serializers.ValidationError({"bareme": "Le barème doit être supérieur à 0."})
        return attrs


class NoteSerializer(serializers.ModelSerializer):
    eleve_nom = serializers.CharField(source="inscription.eleve.__str__", read_only=True)
    matiere_nom = serializers.CharField(source="matiere.nom", read_only=True)
    valeur_sur_20 = serializers.FloatField(read_only=True)

    class Meta:
        model = Note
        fields = "__all__"


class MoyenneMatiereSerializer(serializers.ModelSerializer):
    matiere_nom = serializers.CharField(source="matiere.nom", read_only=True)
    eleve_nom = serializers.CharField(source="inscription.eleve.__str__", read_only=True)

    class Meta:
        model = MoyenneMatiere
        fields = "__all__"


class BulletinSerializer(serializers.ModelSerializer):
    eleve_nom = serializers.CharField(source="inscription.eleve.__str__", read_only=True)
    classe_nom = serializers.CharField(source="inscription.classe.nom", read_only=True)
    periode_libelle = serializers.CharField(source="periode.libelle", read_only=True)
    moyennes_matieres = serializers.SerializerMethodField()

    class Meta:
        model = Bulletin
        fields = "__all__"
        read_only_fields = ["fichier_pdf", "genere_le"]

    def get_moyennes_matieres(self, obj):
        moyennes = MoyenneMatiere.objects.filter(inscription=obj.inscription, periode=obj.periode).select_related("matiere")
        return MoyenneMatiereSerializer(moyennes, many=True).data


class TableauHonneurSerializer(serializers.ModelSerializer):
    eleve_nom = serializers.CharField(source="inscription.eleve.__str__", read_only=True)
    classe_nom = serializers.CharField(source="inscription.classe.nom", read_only=True)

    class Meta:
        model = TableauHonneur
        fields = "__all__"


class ExamenSerializer(serializers.ModelSerializer):
    classe_nom = serializers.CharField(source="classe.nom", read_only=True)
    matiere_nom = serializers.CharField(source="matiere.nom", read_only=True)

    class Meta:
        model = Examen
        fields = "__all__"


class SujetEvaluationSerializer(serializers.ModelSerializer):
    """Le fichier déposé (PDF ou photo) arrive dans `fichier` et est gardé en base ; il n'est jamais
    renvoyé tel quel : on le récupère mis en page via /sujets/<id>/pdf/."""
    fichier = serializers.FileField(write_only=True, required=False, allow_null=True)
    retirer_fichier = serializers.BooleanField(write_only=True, required=False, default=False)
    intitule = serializers.CharField(read_only=True)
    type_label = serializers.CharField(source="get_type_sujet_display", read_only=True)
    statut_label = serializers.CharField(source="get_statut_display", read_only=True)
    classe_nom = serializers.CharField(source="classe.nom", read_only=True)
    matiere_nom = serializers.CharField(source="matiere.nom", read_only=True)
    periode_libelle = serializers.CharField(source="periode.libelle", read_only=True, default="")
    enseignant_nom = serializers.SerializerMethodField()
    imprime_par_nom = serializers.SerializerMethodField()
    a_un_fichier = serializers.SerializerMethodField()
    effectif = serializers.SerializerMethodField()

    class Meta:
        model = SujetEvaluation
        exclude = ["fichier_contenu"]
        read_only_fields = ["id", "etablissement", "auteur", "statut", "envoye_le", "imprime_le", "imprime_par", "fichier_nom", "fichier_type"]

    def get_enseignant_nom(self, obj):
        return str(obj.enseignant) if obj.enseignant_id else ""

    def get_imprime_par_nom(self, obj):
        return obj.imprime_par.get_full_name() if obj.imprime_par_id else ""

    def get_a_un_fichier(self, obj):
        return bool(obj.fichier_nom)

    def get_effectif(self, obj):
        """Nombre de copies à imprimer : élèves inscrits dans la classe."""
        if hasattr(obj, "effectif_classe"):
            return obj.effectif_classe
        return obj.classe.inscriptions.filter(statut="active").count()

    def validate(self, attrs):
        from apps.academics.sujets import FichierRefuse, verifier_fichier

        fichier = attrs.pop("fichier", None)
        retirer = attrs.pop("retirer_fichier", False)
        if fichier:
            contenu = fichier.read()
            try:
                attrs["fichier_type"] = verifier_fichier(fichier.name, contenu)
            except FichierRefuse as exc:
                raise serializers.ValidationError({"fichier": str(exc)}) from exc
            attrs["fichier_contenu"] = contenu
            attrs["fichier_nom"] = fichier.name[:255]
        elif retirer:
            attrs.update(fichier_contenu=None, fichier_nom="", fichier_type="")

        instance = self.instance
        contenu_texte = attrs.get("contenu", instance.contenu if instance else "")
        a_un_fichier = bool(attrs.get("fichier_nom", instance.fichier_nom if instance else ""))
        if not (contenu_texte or "").strip() and not a_un_fichier:
            raise serializers.ValidationError({"contenu": "Écrivez le sujet ou déposez-le en PDF ou en photo."})
        classe = attrs.get("classe", getattr(instance, "classe", None))
        periode = attrs.get("periode", getattr(instance, "periode", None))
        if classe and periode and periode.annee_scolaire_id != classe.annee_scolaire_id:
            raise serializers.ValidationError({"periode": "Cette période n'appartient pas à l'année scolaire de la classe."})
        return attrs
