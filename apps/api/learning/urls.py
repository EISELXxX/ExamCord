from django.urls import path

from . import views, books, social

from . import placement

urlpatterns = [
    path("media/<int:topic>/<slug:digest>/", views.study_image),
    path("survey/", placement.survey),
    path("placement/", placement.placement),
    path("social/", social.social),
    path("plan/", views.save_plan),
    path("cards/limit/", views.daily_limit),
    path("books/", books.books),
    path("books/<int:book>/<int:page>/", books.books),
    path("state/", views.state),
    path("auth/register/", views.register),
    path("auth/login/", views.login),
    path("auth/beta/", views.beta_login),
    path("auth/logout/", views.logout),
    path("profile/", views.profile),
    path("subject/", views.select_subject),
    path("read/", views.read),
    path("bookmark/", views.bookmark),
    path("review/", views.review),
    path("attempts/start/", views.start),
    path("attempts/answer/", views.answer),
    path("attempts/finish/", views.finish),
]
