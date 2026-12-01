import datetime

from django.core.files.base import ContentFile
from django.db import transaction
from django.db.models import Count, Prefetch, Q
from django.utils import timezone
from django.http import FileResponse, HttpResponse
from django.shortcuts import get_object_or_404
from rest_framework import mixins, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.parsers import FormParser, MultiPartParser
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from apps.core.models import Classe
from apps.core.pdf_utils import generer_carte_scolaire_pdf
from apps.core.pagination import PaginationAjustable
from apps.core.permissions import IsAdmin, IsAdminOrReadOnly, IsAdminOuSurveillant
from apps.students import importation
from apps.students.archives import archiver_apres_operation, creer_archive, creer_archive_etablissement, donnees_eleve
from apps.students.exports import classeur_eleves, nom_fichier_excel
from apps.students.models import Absence, ArchiveEleves, CarteScolaire, Eleve, Inscription, SanctionRecompense
from apps.students.serializers import (
    AbsenceSerializer,
    ArchiveElevesSerializer,
    CarteScolaireSerializer,
    EleveSerializer,
    InscriptionSerializer,
    SanctionRecompenseSerializer,
)
from apps.core.tenancy import (
    EtablissementScopedMixin, classe_du_perimetre, etablissement_actif_id, verifier_etablissement,
)

XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


def _etablissement_cible(request):
    """Établissement concerné par un export ou une archive : l'établissement actif de l'utilisateur."""
    from apps.core.models import Etablissement

    demande = request.query_params.get("etablissement") or request.data.get("etablissement")
    etablissement_id = verifier_etablissement(request.user, demande)
    if not etablissement_id:
        raise ValidationError({"etablissement": "Choisissez d'abord un établissement."})
    return get_object_or_404(Etablissement, pk=etablissement_id)


class EleveViewSet(EtablissementScopedMixin, viewsets.ModelViewSet):
    etablissement_field = "etablissement"
    queryset = Eleve.objects.select_related("etablissement", "user")
    serializer_class = EleveSerializer
    permission_classes = [IsAdminOrReadOnly]
    pagination_class = PaginationAjustable
    filterset_fields = ["etablissement", "sexe", "actif", "user"]
    search_fields = ["nom", "prenom", "matricule"]

    def get_queryset(self):
        """?classe=<id> : élèves inscrits (inscription active) dans la classe ; ?classe=aucune : sans classe."""
        actives = Inscription.objects.filter(statut="active").select_related("classe").order_by("-date_inscription")
        qs = Eleve.objects.select_related("etablissement", "user").prefetch_related(
            Prefetch("inscriptions", queryset=actives, to_attr="inscriptions_actives"),
        )
        classe = self.request.query_params.get("classe")
        if classe == "aucune":
            qs = qs.exclude(inscriptions__statut="active")
        elif classe:
            if not str(classe).isdigit():
                raise ValidationError({"classe": "Classe invalide."})
            qs = qs.filter(inscriptions__classe_id=classe, inscriptions__statut="active").distinct()
        return qs

    def perform_create(self, serializer):
        eleve = serializer.save()
        archiver_apres_operation(eleve.etablissement_id, self.request.user, "creation", f"Inscription de l'élève {eleve}")

    def perform_update(self, serializer):
        eleve = serializer.save()
        archiver_apres_operation(eleve.etablissement_id, self.request.user, "modification", f"Modification du profil de {eleve}")

    def perform_destroy(self, instance):
        avant = donnees_eleve(instance)
        etablissement_id, libelle = instance.etablissement_id, str(instance)
        instance.delete()
        archiver_apres_operation(etablissement_id, self.request.user, "suppression", f"Suppression de l'élève {libelle}", avant=avant)

    @action(detail=False, methods=["get"], permission_classes=[IsAdmin])
    def export_excel(self, request):
        """Liste des élèves en Excel : ?classe=<id> pour une classe, sinon toutes les classes (un onglet par classe)."""
        etablissement = _etablissement_cible(request)
        classe_id = request.query_params.get("classe")
        classe = classe_du_perimetre(request.user, classe_id) if classe_id else None
        if classe is not None and classe.etablissement_id != etablissement.pk:
            raise PermissionDenied("Cette classe appartient à un autre établissement.")
        reponse = HttpResponse(classeur_eleves(etablissement, classe), content_type=XLSX)
        reponse["Content-Disposition"] = f'attachment; filename="{nom_fichier_excel(etablissement, classe)}"'
        return reponse

    @action(detail=False, methods=["post"], permission_classes=[IsAdmin], url_path="importer/analyser",
            parser_classes=[MultiPartParser, FormParser])
    def importer_analyser(self, request):
        """Lit une liste d'élèves (Excel, CSV ou PDF) et renvoie un aperçu, sans rien enregistrer.
        ?classe=<id> (facultatif) : classe des élèves dont le fichier n'indique pas la classe."""
        etablissement = _etablissement_cible(request)
        fichier = request.FILES.get("fichier")
        if not fichier:
            raise ValidationError({"fichier": "Choisissez un fichier Excel, CSV ou PDF."})
        classe_id = request.data.get("classe")
        classe = classe_du_perimetre(request.user, classe_id) if classe_id else None
        if fichier.size > importation.TAILLE_MAX:
            raise ValidationError({"fichier": "Le fichier dépasse 10 Mo."})
        try:
            return Response(importation.analyser_fichier(fichier.name, fichier.read(), etablissement, classe))
        except importation.FichierIllisible as exc:
            raise ValidationError({"fichier": str(exc)}) from exc

    @action(detail=False, methods=["post"], permission_classes=[IsAdmin])
    def importer(self, request):
        """Inscrit les élèves de l'aperçu (éventuellement corrigé) : {"lignes": [...]}."""
        etablissement = _etablissement_cible(request)
        lignes = request.data.get("lignes")
        if not isinstance(lignes, list) or not lignes:
            raise ValidationError({"lignes": "Aucun élève à importer."})
        if len(lignes) > importation.LIGNES_MAX:
            raise ValidationError({"lignes": f"{importation.LIGNES_MAX} élèves au maximum par import."})
        lignes = [l for l in lignes if isinstance(l, dict)]
        resultat = importation.importer_lignes(lignes, etablissement)
        if resultat["inscrits"]:
            detail = ", ".join(f"{nom} : {n}" for nom, n in sorted(resultat["par_classe"].items()))
            archiver_apres_operation(etablissement.pk, request.user, "import",
                                     f"Import d'une liste : {resultat['inscrits']} élève(s) inscrit(s) ({detail})")
        return Response(resultat)

    @action(detail=True, methods=["get"], permission_classes=[IsAuthenticated])
    def historique(self, request, pk=None):
        """Historique scolaire complet : inscriptions, absences, sanctions/récompenses."""
        eleve = self.get_object()
        user = request.user
        est_autorise = (
            user.est_admin or user.est_enseignant or user.est_surveillant
            or (user.est_eleve and eleve.user_id == user.id)
            or (user.est_parent and eleve.parents_lies.filter(parent=user).exists())
        )
        if not est_autorise:
            return Response({"detail": "Non autorisé."}, status=403)
        inscriptions = eleve.inscriptions.select_related("classe", "annee_scolaire").order_by("-date_inscription")
        data = []
        for insc in inscriptions:
            data.append({
                "annee_scolaire": insc.annee_scolaire.libelle,
                "classe": insc.classe.nom,
                "statut": insc.get_statut_display(),
                "redoublant": insc.redoublant,
                "nb_absences": insc.absences.filter(type_evenement="absence").count(),
                "nb_retards": insc.absences.filter(type_evenement="retard").count(),
                "sanctions": insc.sanctions_recompenses.filter(nature="sanction").count(),
                "recompenses": insc.sanctions_recompenses.filter(nature="recompense").count(),
            })
        return Response({"eleve": EleveSerializer(eleve).data, "parcours": data})


class InscriptionViewSet(EtablissementScopedMixin, viewsets.ModelViewSet):
    etablissement_field = "eleve__etablissement"
    etablissement_coherence = ("eleve__etablissement", "classe__etablissement")
    serializer_class = InscriptionSerializer
    filterset_fields = ["classe", "annee_scolaire", "statut", "type_inscription", "boursier", "redoublant", "eleve"]
    search_fields = ["eleve__nom", "eleve__prenom", "eleve__matricule"]

    def get_queryset(self):
        qs = Inscription.objects.select_related("eleve", "classe", "annee_scolaire")
        user = self.request.user
        if user.est_admin or user.est_enseignant or user.est_comptable:
            return qs
        if user.est_surveillant:
            return qs.filter(eleve__etablissement__in=user.etablissements.all())
        if user.est_eleve:
            return qs.filter(eleve__user=user)
        if user.est_parent:
            return qs.filter(eleve__parents_lies__parent=user)
        return qs.none()

    def get_permissions(self):
        if self.action in ("create", "update", "partial_update", "destroy"):
            return [IsAdmin()]
        return [IsAuthenticated()]

    def perform_create(self, serializer):
        insc = serializer.save()
        archiver_apres_operation(insc.eleve.etablissement_id, self.request.user, "inscription",
                                 f"{insc.eleve} inscrit(e) en {insc.classe.nom} ({insc.annee_scolaire.libelle})")

    def perform_update(self, serializer):
        insc = serializer.save()
        archiver_apres_operation(insc.eleve.etablissement_id, self.request.user, "changement_classe",
                                 f"{insc.eleve} : {insc.classe.nom} ({insc.annee_scolaire.libelle}), statut {insc.get_statut_display()}")

    def perform_destroy(self, instance):
        etablissement_id = instance.eleve.etablissement_id
        libelle = f"Inscription de {instance.eleve} en {instance.classe.nom} ({instance.annee_scolaire.libelle}) supprimée"
        avant = donnees_eleve(instance.eleve)
        instance.delete()
        archiver_apres_operation(etablissement_id, self.request.user, "suppression", libelle, avant=avant)


class ArchiveElevesViewSet(EtablissementScopedMixin, mixins.ListModelMixin, viewsets.GenericViewSet):
    """Archives ZIP des données élèves de l'établissement actif (administrateurs)."""
    etablissement_field = "etablissement"
    queryset = ArchiveEleves.objects.select_related("auteur").defer("contenu")
    serializer_class = ArchiveElevesSerializer
    permission_classes = [IsAdmin]
    pagination_class = PaginationAjustable
    filterset_fields = ["portee"]

    @action(detail=True, methods=["get"])
    def telecharger(self, request, pk=None):
        archive = get_object_or_404(self.get_queryset().defer(None), pk=pk)
        reponse = HttpResponse(bytes(archive.contenu), content_type="application/zip")
        reponse["Content-Disposition"] = f'attachment; filename="{archive.nom_fichier}"'
        return reponse

    @action(detail=False, methods=["post"])
    def creer(self, request):
        """« Archiver maintenant » : archive complète immédiate, indépendante des opérations."""
        etablissement = _etablissement_cible(request)
        if request.data.get("portee") == "etablissement":
            archive = creer_archive_etablissement(etablissement, request.user)
        else:
            archive = creer_archive(etablissement, request.user, "manuelle", "Archive créée à la demande", regrouper=False)
        return Response(self.get_serializer(archive).data, status=201)


def _scoper_par_eleve_ou_parent(qs, user, chemin="inscription__eleve"):
    """Restreint un queryset aux données du propre profil élève (ou de l'enfant, pour un parent).
    Admin et enseignant voient tout ; le surveillant voit les élèves de ses établissements ;
    les autres rôles ne voient rien."""
    if user.est_admin or user.est_enseignant:
        return qs
    if user.est_surveillant:
        return qs.filter(**{f"{chemin}__etablissement__in": user.etablissements.all()})
    if user.est_eleve:
        return qs.filter(**{f"{chemin}__user": user})
    if user.est_parent:
        return qs.filter(**{f"{chemin}__parents_lies__parent": user})
    return qs.none()


def _date_parametre(valeur):
    """Date AAAA-MM-JJ d'un paramètre (aujourd'hui si absent)."""
    if not valeur:
        return timezone.localdate()
    try:
        return datetime.date.fromisoformat(str(valeur))
    except ValueError as exc:
        raise ValidationError({"date": "Date invalide (format AAAA-MM-JJ)."}) from exc


class IsPersonnelVieScolaire(IsAuthenticated):
    """Appel des classes : administration, surveillants et enseignants."""

    def has_permission(self, request, view):
        user = request.user
        return super().has_permission(request, view) and (user.est_admin or user.est_surveillant or user.est_enseignant)


def _verifier_inscription_accessible(user, inscription):
    """Un surveillant ne peut agir que sur les élèves de ses établissements."""
    if user.est_surveillant and not user.etablissements.filter(pk=inscription.eleve.etablissement_id).exists():
        raise PermissionDenied("Cet élève n'appartient pas à votre établissement.")


class AbsenceViewSet(EtablissementScopedMixin, viewsets.ModelViewSet):
    etablissement_field = "inscription__eleve__etablissement"
    serializer_class = AbsenceSerializer
    pagination_class = PaginationAjustable
    filterset_fields = ["inscription", "inscription__classe", "type_evenement", "justifiee", "date"]

    def get_queryset(self):
        qs = Absence.objects.select_related("inscription__eleve", "inscription__classe")
        return _scoper_par_eleve_ou_parent(qs, self.request.user)

    def get_permissions(self):
        if self.action in ("create", "update", "partial_update", "destroy"):
            return [IsAdminOuSurveillant()]
        if self.action in ("classes", "appel"):
            return [IsPersonnelVieScolaire()]
        return [IsAuthenticated()]

    @action(detail=False, methods=["get"])
    def classes(self, request):
        """Classes de l'établissement actif avec leur effectif (inscriptions actives) et, pour ?date=
        (aujourd'hui par défaut), le nombre d'absents et de retards signalés."""
        jour = _date_parametre(request.query_params.get("date"))
        actif = etablissement_actif_id(request.user)
        classes = Classe.objects.select_related("annee_scolaire", "niveau")
        if actif is not None:
            classes = classes.filter(etablissement_id=actif)
        if classes.filter(annee_scolaire__est_courante=True).exists():
            classes = classes.filter(annee_scolaire__est_courante=True)
        actives = Q(inscriptions__statut="active")
        du_jour = Q(inscriptions__statut="active", inscriptions__absences__date=jour)
        classes = classes.annotate(
            effectif=Count("inscriptions", filter=actives, distinct=True),
            absents=Count("inscriptions", filter=du_jour & Q(inscriptions__absences__type_evenement="absence"), distinct=True),
            retards=Count("inscriptions", filter=du_jour & Q(inscriptions__absences__type_evenement="retard"), distinct=True),
        ).order_by("niveau__ordre", "nom")
        return Response({
            "date": jour,
            "classes": [
                {"id": c.id, "nom": c.nom, "niveau": c.niveau.nom, "annee_scolaire": c.annee_scolaire.libelle,
                 "effectif": c.effectif, "absents": c.absents, "retards": c.retards}
                for c in classes
            ],
        })

    @action(detail=False, methods=["get", "post"])
    def appel(self, request):
        """Appel d'une classe pour une journée.

        GET ?classe=<id>&date=AAAA-MM-JJ : tous les élèves inscrits dans la classe, avec leur état du jour.
        POST {classe, date, lignes: [{inscription, statut: present|absence|retard, justifiee, motif,
        duree_minutes_retard}]} : enregistre l'appel en une fois (un « présent » efface le signalement du jour).
        Seuls les signalements de la journée entière sont concernés, pas ceux d'un créneau précis.
        """
        donnees = request.query_params if request.method == "GET" else request.data
        classe_id = donnees.get("classe")
        if not str(classe_id or "").isdigit():
            raise ValidationError({"classe": "Choisissez une classe."})
        classe = classe_du_perimetre(request.user, classe_id)
        jour = _date_parametre(donnees.get("date"))
        inscriptions = list(
            Inscription.objects.filter(classe=classe, statut="active").select_related("eleve")
            .order_by("eleve__nom", "eleve__prenom")
        )

        if request.method == "POST":
            lignes = donnees.get("lignes")
            if not isinstance(lignes, list):
                raise ValidationError({"lignes": "Liste des élèves attendue."})
            par_id = {str(i.pk): i for i in inscriptions}
            with transaction.atomic():
                for ligne in lignes:
                    inscription = par_id.get(str((ligne or {}).get("inscription")))
                    if inscription is None:
                        continue  # élève d'une autre classe ou qui n'y est plus inscrit
                    statut = ligne.get("statut")
                    du_jour = Absence.objects.filter(inscription=inscription, date=jour, creneau__isnull=True)
                    if statut not in ("absence", "retard"):
                        du_jour.delete()
                        continue
                    minutes = ligne.get("duree_minutes_retard")
                    valeurs = {
                        "type_evenement": statut,
                        "justifiee": bool(ligne.get("justifiee")),
                        "motif": str(ligne.get("motif") or "")[:255],
                        "duree_minutes_retard": int(minutes) if statut == "retard" and str(minutes or "").isdigit() else None,
                    }
                    existante = du_jour.first()
                    if existante:
                        du_jour.exclude(pk=existante.pk).delete()
                        for champ, valeur in valeurs.items():
                            setattr(existante, champ, valeur)
                        existante.save()
                    else:
                        Absence.objects.create(inscription=inscription, date=jour, signale_par=request.user, **valeurs)

        signalements = {
            a.inscription_id: a
            for a in Absence.objects.filter(inscription__in=inscriptions, date=jour, creneau__isnull=True).order_by("created_at")
        }
        eleves = []
        for insc in inscriptions:
            a = signalements.get(insc.pk)
            eleves.append({
                "inscription": str(insc.pk), "eleve": str(insc.eleve_id), "matricule": insc.eleve.matricule,
                "nom": insc.eleve.nom, "prenom": insc.eleve.prenom, "sexe": insc.eleve.sexe,
                "statut": a.type_evenement if a else "present",
                "justifiee": a.justifiee if a else False, "motif": a.motif if a else "",
                "duree_minutes_retard": a.duree_minutes_retard if a else None,
            })
        return Response({
            "classe": {"id": classe.id, "nom": classe.nom, "annee_scolaire": classe.annee_scolaire.libelle},
            "date": jour,
            "effectif": len(eleves),
            "absents": sum(e["statut"] == "absence" for e in eleves),
            "retards": sum(e["statut"] == "retard" for e in eleves),
            "eleves": eleves,
        })

    def perform_create(self, serializer):
        _verifier_inscription_accessible(self.request.user, serializer.validated_data["inscription"])
        serializer.save(signale_par=self.request.user)

    def perform_update(self, serializer):
        _verifier_inscription_accessible(
            self.request.user, serializer.validated_data.get("inscription", serializer.instance.inscription)
        )
        serializer.save()


class SanctionRecompenseViewSet(EtablissementScopedMixin, viewsets.ModelViewSet):
    etablissement_field = "inscription__eleve__etablissement"
    serializer_class = SanctionRecompenseSerializer
    permission_classes = [IsAdminOuSurveillant]
    filterset_fields = ["inscription", "nature", "periode"]

    def get_queryset(self):
        qs = SanctionRecompense.objects.select_related("inscription__eleve")
        return _scoper_par_eleve_ou_parent(qs, self.request.user)

    def perform_create(self, serializer):
        _verifier_inscription_accessible(self.request.user, serializer.validated_data["inscription"])
        serializer.save(decidee_par=self.request.user)

    def perform_update(self, serializer):
        _verifier_inscription_accessible(
            self.request.user, serializer.validated_data.get("inscription", serializer.instance.inscription)
        )
        serializer.save()


class CarteScolaireViewSet(EtablissementScopedMixin, viewsets.ModelViewSet):
    etablissement_field = "inscription__eleve__etablissement"
    serializer_class = CarteScolaireSerializer
    filterset_fields = ["inscription"]

    def get_queryset(self):
        qs = CarteScolaire.objects.select_related("inscription__eleve", "inscription__classe")
        return _scoper_par_eleve_ou_parent(qs, self.request.user)

    def get_permissions(self):
        if self.action in (
            "create", "update", "partial_update", "destroy",
            "generer_pour_inscription", "generer_pour_eleve", "generer_pour_classe",
        ):
            return [IsAdmin()]
        return [IsAuthenticated()]

    @action(detail=True, methods=["get"])
    def pdf(self, request, pk=None):
        """Génère (ou régénère) et retourne le PDF de la carte scolaire au format PVC CR80."""
        carte = self.get_object()
        inscription = carte.inscription
        eleve = inscription.eleve
        buffer = generer_carte_scolaire_pdf(eleve, inscription, eleve.etablissement, qr_data=carte.qr_code_data)
        carte.fichier_pdf.save(f"carte_{eleve.matricule}.pdf", ContentFile(buffer.getvalue()), save=True)
        buffer.seek(0)
        return FileResponse(buffer, as_attachment=False, filename=f"carte_{eleve.matricule}.pdf", content_type="application/pdf")

    @action(detail=False, methods=["post"])
    def generer_pour_inscription(self, request):
        """Crée (si besoin) et génère la carte scolaire pour une inscription donnée."""
        inscription_id = request.data.get("inscription")
        try:
            inscription = Inscription.objects.select_related("eleve", "classe", "annee_scolaire").filter(
                **self._filtre_actif("eleve__etablissement_id")
            ).get(pk=inscription_id)
        except Inscription.DoesNotExist:
            return Response({"detail": "Inscription introuvable."}, status=404)
        carte, _ = CarteScolaire.objects.get_or_create(inscription=inscription)
        return Response(CarteScolaireSerializer(carte).data, status=201)

    def _filtre_actif(self, champ):
        """Filtre {champ: établissement actif} (vide pour un super administrateur sans établissement)."""
        actif = etablissement_actif_id(self.request.user)
        return {} if actif is None else {champ: actif}

    @action(detail=False, methods=["post"])
    def generer_pour_eleve(self, request):
        """Crée ou retrouve la carte scolaire pour le profil élève donné."""
        eleve_id = request.data.get("eleve")
        try:
            eleve = Eleve.objects.filter(**self._filtre_actif("etablissement_id")).get(pk=eleve_id)
        except Eleve.DoesNotExist:
            return Response({"detail": "Élève introuvable."}, status=404)

        inscription = eleve.inscription_courante or eleve.inscriptions.select_related("eleve", "classe", "annee_scolaire").order_by("-date_inscription").first()
        if not inscription:
            return Response({"detail": "Cet élève n'a aucune inscription active."}, status=400)

        carte, _ = CarteScolaire.objects.get_or_create(inscription=inscription)
        return Response(CarteScolaireSerializer(carte).data, status=201)

    @action(detail=False, methods=["post"])
    def generer_pour_classe(self, request):
        """Génère les cartes scolaires pour tous les élèves inscrits dans une classe."""
        classe_id = request.data.get("classe")
        inscriptions = Inscription.objects.filter(
            classe_id=classe_id, statut="active", **self._filtre_actif("classe__etablissement_id")
        ).select_related("eleve", "classe", "annee_scolaire")
        if not inscriptions.exists():
            return Response({"detail": "Aucun élève inscrit actif dans cette classe."}, status=400)

        cartes = []
        for insc in inscriptions:
            carte, _ = CarteScolaire.objects.get_or_create(inscription=insc)
            cartes.append(CarteScolaireSerializer(carte).data)

        return Response({
            "detail": f"{len(cartes)} cartes scolaires prêtes pour la classe.",
            "count": len(cartes),
            "results": cartes,
        }, status=201)
