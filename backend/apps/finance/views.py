from datetime import timedelta

from django.core.files.base import ContentFile
from django.db import transaction
from django.db.models import Count, F, Q, Sum
from django.db.models.functions import TruncMonth
from django.http import FileResponse
from django.utils import timezone
from rest_framework import viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from apps.core.models import Classe
from apps.core.pagination import PaginationAjustable
from apps.core.permissions import IsAdminOuComptable
from apps.finance.models import BaremeFrais, Bourse, FactureFrais, Paiement, TypeFrais
from apps.students.models import Inscription
from apps.finance.pdf import generer_facture_pdf, generer_recu_pdf, numero_facture
from apps.finance.serializers import (
    BaremeFraisSerializer,
    BourseSerializer,
    FactureFraisSerializer,
    PaiementSerializer,
    TypeFraisSerializer,
)
from apps.core.tenancy import EtablissementScopedMixin, classe_du_perimetre, etablissement_actif_id, verifier_etablissement


def _scoper_par_eleve_ou_parent(qs, user, chemin):
    """Restreint un queryset aux données du propre profil élève (ou de l'enfant, pour un parent).
    Admin et comptable voient tout ; élève/parent ne voient que leurs propres données ; les autres rôles ne voient rien."""
    if user.est_admin or user.est_comptable:
        return qs
    if user.est_eleve:
        return qs.filter(**{f"{chemin}__user": user})
    if user.est_parent:
        return qs.filter(**{f"{chemin}__parents_lies__parent": user})
    return qs.none()


class TypeFraisViewSet(EtablissementScopedMixin, viewsets.ModelViewSet):
    etablissement_field = "etablissement"
    queryset = TypeFrais.objects.all()
    serializer_class = TypeFraisSerializer
    permission_classes = [IsAdminOuComptable]
    filterset_fields = ["etablissement", "periodicite", "obligatoire"]


class BaremeFraisViewSet(EtablissementScopedMixin, viewsets.ModelViewSet):
    etablissement_field = "type_frais__etablissement"
    etablissement_coherence = ("type_frais__etablissement", "niveau__etablissement", "annee_scolaire__etablissement")
    queryset = BaremeFrais.objects.select_related("type_frais", "niveau", "annee_scolaire")
    serializer_class = BaremeFraisSerializer
    permission_classes = [IsAdminOuComptable]
    filterset_fields = ["type_frais", "niveau", "annee_scolaire"]


class BourseViewSet(EtablissementScopedMixin, viewsets.ModelViewSet):
    etablissement_field = "inscription__eleve__etablissement"
    queryset = Bourse.objects.select_related("inscription__eleve")
    serializer_class = BourseSerializer
    permission_classes = [IsAdminOuComptable]
    filterset_fields = ["inscription", "type_bourse", "actif"]

    def perform_create(self, serializer):
        serializer.save(approuve_par=self.request.user)


class FactureFraisViewSet(EtablissementScopedMixin, viewsets.ModelViewSet):
    etablissement_field = "inscription__eleve__etablissement"
    etablissement_coherence = ("inscription__eleve__etablissement", "type_frais__etablissement")
    serializer_class = FactureFraisSerializer
    pagination_class = PaginationAjustable
    filterset_fields = ["inscription", "inscription__eleve", "inscription__classe", "type_frais", "periode", "statut"]
    search_fields = ["inscription__eleve__nom", "inscription__eleve__prenom", "inscription__eleve__matricule"]

    def get_queryset(self):
        qs = FactureFrais.objects.select_related("inscription__eleve", "inscription__classe", "type_frais", "periode").prefetch_related("paiements")
        return _scoper_par_eleve_ou_parent(qs, self.request.user, "inscription__eleve")

    def get_permissions(self):
        if self.action in ("create", "update", "partial_update", "destroy", "classes", "eleves_classe", "par_classe"):
            return [IsAdminOuComptable()]
        return [IsAuthenticated()]

    @staticmethod
    def _soldes_par(cle, factures):
        """{valeur de `cle`: (nombre de factures non soldées, reste à payer)} pour des factures non annulées."""
        dus = factures.values(cle).annotate(net=Sum(F("montant_du") - F("montant_remise")), nb=Count("id"))
        payes = dict(
            factures.filter(paiements__annule=False).values(cle).annotate(paye=Sum("paiements__montant"))
            .values_list(cle, "paye")
        )
        ouvertes = dict(factures.exclude(statut="payee").values(cle).annotate(nb=Count("id")).values_list(cle, "nb"))
        return {d[cle]: (ouvertes.get(d[cle], 0), float((d["net"] or 0) - (payes.get(d[cle]) or 0))) for d in dus}

    @action(detail=False, methods=["get"])
    def classes(self, request):
        """Classes de l'établissement actif : effectif complet, factures non soldées et reste à recouvrer."""
        actif = etablissement_actif_id(request.user)
        classes = Classe.objects.select_related("annee_scolaire", "niveau")
        if actif is not None:
            classes = classes.filter(etablissement_id=actif)
        if classes.filter(annee_scolaire__est_courante=True).exists():
            classes = classes.filter(annee_scolaire__est_courante=True)
        classes = classes.annotate(
            effectif=Count("inscriptions", filter=Q(inscriptions__statut="active"), distinct=True)
        ).order_by("niveau__ordre", "nom")
        factures = FactureFrais.objects.filter(inscription__classe__in=classes).exclude(statut="annulee")
        soldes = self._soldes_par("inscription__classe", factures)
        return Response({"classes": [
            {"id": c.id, "nom": c.nom, "niveau": c.niveau.nom, "annee_scolaire": c.annee_scolaire.libelle,
             "effectif": c.effectif, "factures_ouvertes": soldes.get(c.id, (0, 0))[0], "reste": soldes.get(c.id, (0, 0))[1]}
            for c in classes
        ]})

    @action(detail=False, methods=["get"])
    def eleves_classe(self, request):
        """?classe=<id> : tous les élèves inscrits dans la classe, avec ce qu'il leur reste à payer."""
        classe_id = request.query_params.get("classe")
        if not str(classe_id or "").isdigit():
            raise ValidationError({"classe": "Choisissez une classe."})
        classe = classe_du_perimetre(request.user, classe_id)
        inscriptions = list(
            Inscription.objects.filter(classe=classe, statut="active").select_related("eleve").order_by("eleve__nom", "eleve__prenom")
        )
        factures = FactureFrais.objects.filter(inscription__in=inscriptions).exclude(statut="annulee")
        soldes = self._soldes_par("inscription", factures)
        return Response({
            "classe": {"id": classe.id, "nom": classe.nom, "annee_scolaire": classe.annee_scolaire.libelle},
            "effectif": len(inscriptions),
            "eleves": [
                {"inscription": str(i.pk), "eleve": str(i.eleve_id), "nom": i.eleve.nom, "prenom": i.eleve.prenom,
                 "matricule": i.eleve.matricule, "boursier": i.boursier,
                 "factures_ouvertes": soldes.get(i.pk, (0, 0))[0], "reste": soldes.get(i.pk, (0, 0))[1]}
                for i in inscriptions
            ],
        })

    @action(detail=False, methods=["post"])
    def par_classe(self, request):
        """Crée la même facture pour plusieurs élèves d'une classe en une fois :
        {classe, inscriptions: [...], type_frais, montant_du, montant_remise?, date_echeance, libelle?, periode?}."""
        donnees = request.data
        classe_id = donnees.get("classe")
        if not str(classe_id or "").isdigit():
            raise ValidationError({"classe": "Choisissez une classe."})
        classe = classe_du_perimetre(request.user, classe_id)
        choisies = {str(x) for x in (donnees.get("inscriptions") or [])}
        inscriptions = [i for i in Inscription.objects.filter(classe=classe, statut="active") if str(i.pk) in choisies]
        if not inscriptions:
            raise ValidationError({"inscriptions": "Sélectionnez au moins un élève de la classe."})
        commun = {c: donnees.get(c) for c in ("type_frais", "montant_du", "montant_remise", "date_echeance", "libelle", "periode")
                  if donnees.get(c) not in (None, "")}
        with transaction.atomic():
            creees = []
            for inscription in inscriptions:
                serializer = self.get_serializer(data={**commun, "inscription": inscription.pk})
                serializer.is_valid(raise_exception=True)
                if serializer.validated_data["type_frais"].etablissement_id != classe.etablissement_id:
                    raise PermissionDenied("Ce type de frais appartient à un autre établissement.")
                creees.append(serializer.save())
        return Response({"creees": len(creees)}, status=201)

    @action(detail=True, methods=["get"])
    def pdf(self, request, pk=None):
        """Facture imprimable (PDF A4) avec l'en-tête de l'établissement et l'historique des paiements."""
        facture = self.get_object()
        buffer = generer_facture_pdf(facture, facture.inscription.eleve.etablissement)
        return FileResponse(buffer, as_attachment=False, filename=f"{numero_facture(facture)}.pdf",
                            content_type="application/pdf")


class PaiementViewSet(EtablissementScopedMixin, viewsets.ModelViewSet):
    etablissement_field = "facture__inscription__eleve__etablissement"
    serializer_class = PaiementSerializer
    filterset_fields = ["facture", "mode_paiement", "annule", "date_paiement"]

    def get_queryset(self):
        qs = Paiement.objects.select_related("facture__inscription__eleve")
        return _scoper_par_eleve_ou_parent(qs, self.request.user, "facture__inscription__eleve")

    def get_permissions(self):
        if self.action in ("create", "update", "partial_update", "destroy"):
            return [IsAdminOuComptable()]
        return [IsAuthenticated()]

    def perform_create(self, serializer):
        serializer.save(encaisse_par=self.request.user)

    @action(detail=True, methods=["get"])
    def recu(self, request, pk=None):
        """Génère et renvoie le reçu de paiement imprimable (PDF A5) aux couleurs de l'établissement."""
        paiement = self.get_object()
        etablissement = paiement.facture.inscription.eleve.etablissement
        buffer = generer_recu_pdf(paiement, etablissement)
        paiement.recu_pdf.save(f"recu_{paiement.numero_recu}.pdf", ContentFile(buffer.getvalue()), save=True)
        buffer.seek(0)
        return FileResponse(buffer, as_attachment=False, filename=f"recu_{paiement.numero_recu}.pdf", content_type="application/pdf")


class DashboardFinancierView(viewsets.ViewSet):
    """Tableau de bord financier : totaux facturés, encaissés, impayés."""
    permission_classes = [IsAdminOuComptable]

    def list(self, request):
        etablissement_id = verifier_etablissement(request.user, request.query_params.get("etablissement"))
        annee_id = request.query_params.get("annee_scolaire")
        factures = FactureFrais.objects.all()
        if etablissement_id:
            factures = factures.filter(inscription__eleve__etablissement_id=etablissement_id)
        if annee_id:
            factures = factures.filter(inscription__annee_scolaire_id=annee_id)

        total_facture = factures.aggregate(t=Sum("montant_du"))["t"] or 0
        total_remise = factures.aggregate(t=Sum("montant_remise"))["t"] or 0
        total_encaisse = Paiement.objects.filter(facture__in=factures, annule=False).aggregate(t=Sum("montant"))["t"] or 0
        total_du = float(total_facture) - float(total_remise)
        total_impaye = total_du - float(total_encaisse)

        par_statut = {}
        for statut, _ in FactureFrais.STATUT_CHOICES:
            par_statut[statut] = factures.filter(statut=statut).count()

        paiements = Paiement.objects.filter(facture__in=factures, annule=False)
        aujourd_hui = timezone.localdate()

        # Encaissements par mode de paiement
        par_mode = {
            ligne["mode_paiement"]: float(ligne["total"])
            for ligne in paiements.values("mode_paiement").annotate(total=Sum("montant"))
        }
        libelles_modes = dict(Paiement.MODE_CHOICES)

        # Encaissements des 6 derniers mois (y compris le mois en cours)
        debut = (aujourd_hui.replace(day=1) - timedelta(days=150)).replace(day=1)
        par_mois = {
            ligne["mois"].strftime("%Y-%m"): float(ligne["total"])
            for ligne in paiements.filter(date_paiement__gte=debut)
            .annotate(mois=TruncMonth("date_paiement")).values("mois").annotate(total=Sum("montant"))
        }
        mois, curseur = [], debut
        while curseur <= aujourd_hui:
            cle = curseur.strftime("%Y-%m")
            mois.append({"mois": cle, "total": par_mois.get(cle, 0.0)})
            curseur = (curseur + timedelta(days=32)).replace(day=1)

        # Factures en retard (échéance dépassée, pas encore soldées)
        en_retard = [f for f in factures.filter(statut__in=["impayee", "partielle"], date_echeance__lt=aujourd_hui)
                     .prefetch_related("paiements")]
        net = float(total_facture) - float(total_remise)

        return Response({
            "total_facture": float(total_facture),
            "total_remise": float(total_remise),
            "total_net": net,
            "total_encaisse": float(total_encaisse),
            "total_impaye": max(total_impaye, 0),
            "taux_recouvrement": round(float(total_encaisse) / net * 100, 1) if net > 0 else 0,
            "nb_factures": factures.count(),
            "nb_paiements": paiements.count(),
            "encaisse_aujourdhui": float(paiements.filter(date_paiement=aujourd_hui).aggregate(t=Sum("montant"))["t"] or 0),
            "nb_factures_en_retard": len(en_retard),
            "montant_en_retard": float(sum((f.solde for f in en_retard), 0)),
            "repartition_par_statut": par_statut,
            "encaissements_par_mode": [
                {"mode": mode, "libelle": libelles_modes.get(mode, mode), "total": total} for mode, total in par_mode.items()
            ],
            "encaissements_par_mois": mois,
        })
