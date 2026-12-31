from django.conf import settings
from django.conf.urls.static import static
from django.db import connection
from django.http import JsonResponse
from django.urls import include, path
from drf_spectacular.views import SpectacularAPIView, SpectacularSwaggerView
from rest_framework.routers import SimpleRouter

from perus.accounts import api as accounts
from perus.audit import api as audit
from perus.businesses import api as businesses
from perus.catalog import api as catalog
from perus.customers import api as customers
from perus.devices import api as devices
from perus.fiscalisation import api as fiscal
from perus.integrations import api as integrations
from perus.intelligence import api as intelligence
from perus.inventory import api as inventory
from perus.messaging import api as messaging
from perus.notifications import api as notifications
from perus.payments import api as payments
from perus.purchasing import api as purchasing
from perus.reporting import api as reporting
from perus.restaurants import api as restaurants
from perus.sales import api as sales
from perus.subscriptions import api as subscriptions
from perus.support import api as support
from perus.synchronization import api as sync

router = SimpleRouter(trailing_slash=False)
for prefix, view in {
    "employees": accounts.EmployeeViewSet,
    "audit-events": audit.AuditEventViewSet,
    "locations": businesses.LocationViewSet,
    "shops": businesses.ShopViewSet,
    "devices": devices.DeviceViewSet,
    "global-catalogue": catalog.GlobalProductViewSet,
    "categories": catalog.CategoryViewSet,
    "brands": catalog.BrandViewSet,
    "tax-classes": catalog.TaxClassViewSet,
    "modifier-groups": catalog.ModifierGroupViewSet,
    "products": catalog.ProductViewSet,
    "variants": catalog.VariantViewSet,
    "price-lists": catalog.PriceListViewSet,
    "price-rules": catalog.PriceRuleViewSet,
    "promotions": catalog.PromotionViewSet,
    "stock-locations": inventory.StockLocationViewSet,
    "stock-levels": inventory.StockLevelViewSet,
    "stock-movements": inventory.MovementViewSet,
    "stock-reservations": inventory.ReservationViewSet,
    "stock-transfers": inventory.TransferViewSet,
    "stock-counts": inventory.StockCountViewSet,
    "stock-alerts": inventory.AlertViewSet,
    "batches": inventory.BatchViewSet,
    "suppliers": purchasing.SupplierViewSet,
    "supplier-products": purchasing.SupplierProductViewSet,
    "purchase-orders": purchasing.PurchaseOrderViewSet,
    "goods-receipts": purchasing.GoodsReceiptViewSet,
    "supplier-returns": purchasing.SupplierReturnViewSet,
    "expenses": purchasing.ExpenseViewSet,
    "customers": customers.CustomerViewSet,
    "transactions": sales.TransactionViewSet,
    "carts": sales.CartViewSet,
    "shifts": sales.ShiftViewSet,
    "approvals": sales.ApprovalViewSet,
    "floor-areas": restaurants.FloorAreaViewSet,
    "tables": restaurants.TableViewSet,
    "orders": restaurants.OrderViewSet,
    "kitchen-tickets": restaurants.KitchenTicketViewSet,
    "provider-accounts": payments.ProviderAccountViewSet,
    "payment-intents": payments.PaymentIntentViewSet,
    "payment-refunds": payments.PaymentRefundViewSet,
    "channel-accounts": messaging.ChannelAccountViewSet,
    "message-templates": messaging.TemplateViewSet,
    "messages": messaging.MessageViewSet,
    "bounced-addresses": messaging.BouncedAddressViewSet,
    "api-keys": integrations.ApiKeyViewSet,
    "webhook-endpoints": integrations.WebhookEndpointViewSet,
    "webhook-deliveries": integrations.WebhookDeliveryViewSet,
    "sync-operations": sync.SyncOperationViewSet,
    "fiscal-devices": fiscal.FiscalDeviceViewSet,
    "fiscal-days": fiscal.FiscalDayViewSet,
    "fiscal-receipts": fiscal.FiscalReceiptViewSet,
    "subscription-invoices": subscriptions.InvoiceViewSet,
    "subscription-events": subscriptions.SubscriptionEventViewSet,
    "support-tickets": support.TicketViewSet,
    "notifications": notifications.NotificationViewSet,
    "help-articles": support.ArticleViewSet,
    "data-sources": intelligence.DataSourceViewSet,
    "imports": intelligence.ImportRunViewSet,
    "report-schedules": intelligence.ReportScheduleViewSet,
    "platform/plans": subscriptions.PlatformPlanViewSet,
    "platform/subscriptions": subscriptions.PlatformSubscriptionViewSet,
    "platform/invoices": subscriptions.PlatformInvoiceViewSet,
    "platform/tickets": support.PlatformTicketViewSet,
    "platform/articles": support.PlatformArticleViewSet,
    "platform/incidents": support.PlatformIncidentViewSet,
    "platform/announcements": notifications.AnnouncementViewSet,
}.items():
    router.register(prefix, view, basename=prefix)

v1 = [
    path("auth/sign-up", accounts.SignUpView.as_view()),
    path("auth/login", accounts.LoginView.as_view()),
    path("auth/refresh", accounts.RefreshView.as_view()),
    path("auth/logout", accounts.LogoutView.as_view()),
    path("auth/verify-email", accounts.VerifyEmailView.as_view()),
    path("auth/resend-verification", accounts.ResendVerificationView.as_view()),
    path("auth/forgot-password", accounts.ForgotPasswordView.as_view()),
    path("auth/reset-password", accounts.ResetPasswordView.as_view()),
    path("auth/change-password", accounts.ChangePasswordView.as_view()),
    path("auth/accept-invitation", accounts.AcceptInvitationView.as_view()),
    path("auth/me", accounts.MeView.as_view()),
    path("auth/sessions", accounts.SessionListView.as_view()),
    path("auth/sessions/<uuid:pk>", accounts.SessionRevokeView.as_view()),
    path("onboarding", businesses.OnboardingView.as_view()),
    path("business", businesses.BusinessView.as_view()),
    path("device/pair", devices.PairView.as_view()),
    path("device/rotate-token", devices.RotateDeviceTokenView.as_view()),
    path("pos/employees", accounts.PosEmployeesView.as_view()),
    path("pos/login", accounts.PosLoginView.as_view()),
    path("pos/lookup", catalog.LookupView.as_view()),
    path("stock-adjustments", inventory.AdjustmentView.as_view()),
    path("inventory/insights", inventory.InsightView.as_view()),
    path("inventory/insight-policy", inventory.InsightPolicyView.as_view()),
    path("tender-reconciliation", sales.TenderReconciliationView.as_view()),
    path("payments/reconcile", payments.ReconcileView.as_view()),
    path("payments/providers", payments.ProvidersView.as_view()),
    path("intelligence/fields", intelligence.FieldsView.as_view()),
    path("intelligence/overview", intelligence.OverviewView.as_view()),
    path("intelligence/breakdown", intelligence.BreakdownView.as_view()),
    path("intelligence/forecast", intelligence.ForecastView.as_view()),
    path("intelligence/stock", intelligence.StockView.as_view()),
    path("intelligence/customers", intelligence.CustomersView.as_view()),
    path("intelligence/suppliers", intelligence.SuppliersView.as_view()),
    path("intelligence/insights", intelligence.InsightsView.as_view()),
    path("intelligence/export", intelligence.ExportView.as_view()),
    path("webhooks/data/<uuid:pk>", intelligence.DataWebhookView.as_view()),
    path("fiscal/reconcile", fiscal.FiscalReconcileView.as_view()),
    path("device/fiscal", fiscal.TillFiscalView.as_view()),
    path("subscription", subscriptions.SubscriptionView.as_view()),
    path("notification-preferences", notifications.PreferenceView.as_view()),
    path("system-status", support.StatusView.as_view()),
    path("sync/lookup", sync.LookupView.as_view()),
    path("sync/push", sync.PushView.as_view()),
    path("sync/pull", sync.PullView.as_view()),
    path("sync/heartbeat", sync.HeartbeatView.as_view()),
    path("reports/summary", reporting.SummaryView.as_view()),
    path("reports/series", reporting.SeriesView.as_view()),
    path("reports/breakdown", reporting.BreakdownView.as_view()),
    path("reports/tax", reporting.TaxView.as_view()),
    path("reports/cash", reporting.CashView.as_view()),
    path("webhooks/payments/<uuid:pk>", payments.PaymentCallbackView.as_view()),
    path("webhooks/whatsapp/<uuid:pk>", messaging.WhatsAppWebhookView.as_view()),
    path("", include(router.urls)),
]


def health(request):
    with connection.cursor() as cursor:
        cursor.execute("SELECT 1")
    return JsonResponse({"status": "ok"})


handler500 = "perus.core.middleware.server_error"

urlpatterns = [
    path("health", health),
    path("unsubscribe/<str:token>", messaging.unsubscribe_page),
    path("pay/<uuid:pk>", payments.pay_page),
    path("api/v1/", include(v1)),
    path("api/schema", SpectacularAPIView.as_view(permission_classes=[]), name="schema"),
    path("api/docs", SpectacularSwaggerView.as_view(url_name="schema", permission_classes=[])),
]
if settings.DEBUG:
    urlpatterns += static(settings.MEDIA_URL, document_root=settings.MEDIA_ROOT)
