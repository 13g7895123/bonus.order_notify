<?php

namespace Config;

use CodeIgniter\Router\RouteCollection;

/**
 * @var RouteCollection $routes
 */
$routes->get('/', 'Home::index');

$routes->group('api', ['namespace' => 'App\Controllers\Api'], function ($routes) {
    // Auth
    $routes->post('auth/login', 'Auth::login');
    $routes->post('auth/logout', 'Auth::logout');
    $routes->post('auth/refresh', 'Auth::refresh');
    $routes->get('auth/me', 'Auth::me');
    $routes->get('auth/debug', 'Auth::debug');
    $routes->post('auth/impersonate/(:num)', 'Auth::impersonate/$1');
    $routes->post('auth/stop-impersonate', 'Auth::stopImpersonate');

    // Media（圖片／影片上傳、列表、刪除、下載）
    $routes->get('media', 'Media::index');
    $routes->post('media', 'Media::upload');
    $routes->delete('media/(:num)', 'Media::delete/$1');
    // HEAD 供前端先觸發 token 自動續期；GET 為實際下載
    $routes->match(['get', 'head'], 'media/(:num)/download', 'Media::download/$1');

    // Templates
    $routes->get('templates', 'Templates::index');
    $routes->post('templates', 'Templates::create');
    $routes->put('templates/(:num)', 'Templates::update/$1');
    $routes->delete('templates/(:num)', 'Templates::delete/$1');

    // Customers
    $routes->get('customers', 'Customers::index');
    $routes->post('customers', 'Customers::create'); // or update if id present
    $routes->delete('customers/(:num)', 'Customers::delete/$1');

    // Notifications
    $routes->post('notifications/send', 'Notifications::send');
    $routes->post('notifications/import-preview', 'Notifications::importPreview');
    $routes->post('notifications/download-not-found', 'Notifications::downloadNotFoundCustomers');

    // Settings
    // 媒體公開網址（管理員）：固定路徑需放在通用 settings 路由之前
    $routes->get('settings/media-base-url', 'Settings::getMediaBaseUrl');
    $routes->post('settings/media-base-url/test', 'Settings::testMediaBaseUrl');
    $routes->post('settings/media-base-url', 'Settings::saveMediaBaseUrl');
    $routes->get('settings', 'Settings::index');
    $routes->post('settings', 'Settings::update');

    // Messages
    $routes->get('messages', 'Messages::index');
    $routes->get('messages/history/(:num)', 'Messages::history/$1'); // customer_id

    // LINE Webhook & Users
    $routes->post('line/webhook', 'LineWebhook::receive');
    $routes->get('line/users', 'LineWebhook::listUsers');
    $routes->get('line/webhook-logs', 'LineWebhook::debugLogs'); // Legacy
    $routes->get('line/webhook-logs/database', 'LineWebhook::getWebhookLogs'); // New
    $routes->get('line/webhook-logs/stats', 'LineWebhook::getWebhookStats'); // New
    $routes->post('line/webhook/test/(:num)', 'LineWebhook::testWebhook/$1'); // Test webhook connectivity

    // Dashboard Stats
    $routes->get('stats', 'Stats::index');
    $routes->get('admin/dashboard', 'Stats::adminDashboard');
    $routes->get('admin/user-send-stats', 'Stats::adminUserStats');
    $routes->get('admin/user-send-detail/(:num)', 'Stats::userSendDetail/$1');
    $routes->get('admin/duplicate-send-logs', 'Stats::adminDuplicateLogs');

    // Media Management (Admin)
    // 固定路徑必須排在 (:num) 之前，否則會被當成媒體 id
    $routes->get('admin/media/stats', 'AdminMedia::stats');
    $routes->get('admin/media/integrity', 'AdminMedia::integrity');
    $routes->post('admin/media/orphans/delete', 'AdminMedia::deleteOrphans');
    $routes->post('admin/media/batch-delete', 'AdminMedia::batchDelete');
    $routes->get('admin/media', 'AdminMedia::index');
    $routes->get('admin/media/(:num)', 'AdminMedia::show/$1');
    $routes->delete('admin/media/(:num)', 'AdminMedia::delete/$1');
    $routes->post('admin/media/(:num)/regenerate-preview', 'AdminMedia::regeneratePreview/$1');

    // User Management (Admin)
    $routes->get('users', 'Users::index');
    $routes->get('users/me', 'Users::me');
    $routes->put('users/me', 'Users::updateProfile');
    $routes->post('users', 'Users::create');
    $routes->get('users/(:num)/details', 'Users::details/$1');
    $routes->put('users/(:num)', 'Users::update/$1');
    $routes->delete('users/(:num)', 'Users::delete/$1');
    $routes->post('users/(:num)/regenerate-webhook', 'Users::regenerateWebhook/$1');
    $routes->get('users/(:num)/test-line-config', 'Users::testLineConfig/$1');

    // Activity Logs (Admin)
    $routes->get('activity-logs', 'ActivityLogs::index');
    $routes->get('activity-logs/stats', 'ActivityLogs::stats');
    $routes->get('activity-logs/(:num)', 'ActivityLogs::show/$1');
    $routes->delete('activity-logs', 'ActivityLogs::clear');

    // System Logs (read-only, token managed by admins via admin/log-tokens)
    $routes->get('system/logs', 'SystemLogs::index');
    $routes->get('system/logs/files', 'SystemLogs::files');
    $routes->get('system/diagnostics', 'SystemLogs::diagnostics');
    $routes->get('admin/log-tokens', 'LogTokens::index');
    $routes->post('admin/log-tokens', 'LogTokens::create');
    $routes->post('admin/log-tokens/(:num)/refresh', 'LogTokens::refresh/$1');
    $routes->post('admin/log-tokens/(:num)/revoke', 'LogTokens::revoke/$1');

    // User Applications
    $routes->post('applications/apply', 'UserApplications::apply'); // Public - no auth (with invite code)
    $routes->post('applications/invite', 'UserApplications::inviteUsers'); // Logged-in users
    $routes->get('applications', 'UserApplications::index'); // Admin only
    $routes->get('applications/pending-count', 'UserApplications::pendingCount'); // Admin only
    $routes->post('applications/(:num)/approve', 'UserApplications::approve/$1'); // Admin only
    $routes->post('applications/(:num)/reject', 'UserApplications::reject/$1'); // Admin only
    $routes->get('applications/invite-code', 'UserApplications::getInviteCode'); // Admin only
    $routes->put('applications/invite-code', 'UserApplications::updateInviteCode'); // Admin only
});
