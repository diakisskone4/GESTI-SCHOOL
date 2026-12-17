"""Paginations réutilisables de l'API."""
from rest_framework.pagination import PageNumberPagination


class PaginationAjustable(PageNumberPagination):
    """25 lignes par défaut ; ?page_size= permet d'en afficher davantage (5000 au maximum,
    comme le choix « Lignes par page » des écrans)."""
    page_size = 25
    page_size_query_param = "page_size"
    max_page_size = 5000


class PaginationListeDeReference(PaginationAjustable):
    """Listes de référence (matières...) utilisées entières dans les formulaires et menus déroulants :
    200 éléments par défaut au lieu de 25, pour ne pas en masquer une partie."""
    page_size = 200


class PaginationEmploiDuTemps(PaginationAjustable):
    """Un emploi du temps s'affiche toujours en entier : couper la liste ferait disparaître des cours."""
    page_size = 5000
    max_page_size = 5000


class PaginationListeComplete(PaginationAjustable):
    """Listes affichées en entier dans les formulaires (employés, bulletins du mois...) :
    25 lignes par défaut, ?page_size= jusqu'à 5000 pour tout récupérer en une fois."""
    max_page_size = 5000
