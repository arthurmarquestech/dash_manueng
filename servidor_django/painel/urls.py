from django.urls import path, re_path

from . import views

urlpatterns = [
    re_path(r"^proxy/(?P<resto>.*)$", views.proxy),
    path("local/config", views.config),
    path("local/prefs", views.prefs),
]
