<?php

namespace App\Controllers\Api;

use CodeIgniter\RESTful\ResourceController;
use App\Libraries\MediaService;
use App\Traits\AuthTrait;

class Notifications extends ResourceController
{
    /** 月額度用完後中止發送的收件人，寫入 send_log_recipients.error_message */
    public const ABORTED_MESSAGE = '未送出：LINE 推播額度已用完，已中止後續發送';

    use AuthTrait;

    protected $format = 'json';

    /**
     * Wrapper: guarantees every outcome of a send is logged and the client
     * always receives JSON (never an HTML error page it cannot parse).
     * Grep the logs by the [Send xxxxxxxx] request id.
     */
    public function send()
    {
        $this->sendReqId = substr(bin2hex(random_bytes(4)), 0, 8);
        $this->sendStart = microtime(true);
        // Must stay in sync with nginx proxy_read_timeout / fastcgi_read_timeout (300s)
        set_time_limit(300);

        try {
            return $this->doSend();
        } catch (\Throwable $e) {
            $this->sendLog('error', 'UNCAUGHT ' . get_class($e) . ': ' . $e->getMessage()
                . ' @ ' . $e->getFile() . ':' . $e->getLine());
            $this->sendLog('error', 'Stack trace: ' . $e->getTraceAsString());
            return $this->response->setStatusCode(500)->setJSON([
                'status'   => 500,
                'success'  => false,
                'message'  => '發送過程發生系統錯誤（追蹤碼 ' . $this->sendReqId . '）：' . $e->getMessage(),
                'request_id' => $this->sendReqId,
                'messages' => ['error' => $e->getMessage()],
            ]);
        }
    }

    private string $sendReqId = '-';
    private float $sendStart = 0.0;

    private function sendLog(string $level, string $msg): void
    {
        $elapsed = $this->sendStart ? round(microtime(true) - $this->sendStart, 2) : 0;
        log_message($level, "[Send {$this->sendReqId}] (+{$elapsed}s) {$msg}");
    }

    private function doSend()
    {
        $user = $this->getCurrentUser();
        if (!$user) {
            $this->sendLog('warning', 'Unauthorized: no current user');
            return $this->failUnauthorized();
        }

        $userId = (int)$user['id'];
        // Capture when the send request starts; the audit row is written only
        // after LINE finishes processing every recipient.
        $sendStartedAt = date('Y-m-d H:i:s');
        $this->sendLog('info', "========== Send Started ========== user_id={$userId} username=" . ($user['username'] ?? '?')
            . ' php_max_execution_time=' . ini_get('max_execution_time'));

        // Check if user is suspended
        if (!empty($user['is_suspended'])) {
            $this->sendLog('warning', 'Rejected: user is suspended');
            $notice = !empty($user['suspend_notice'])
                ? $user['suspend_notice']
                : '您的帳號目前已被暫停使用，請聯絡管理員。';
            return $this->response->setStatusCode(403)->setJSON([
                'status'    => 403,
                'error'     => 403,
                'suspended' => true,
                'notice'    => $notice,
                'messages'  => ['error' => $notice]
            ]);
        }

        $json = $this->request->getJSON();
        if (!$json || !isset($json->template_id)) {
            $this->sendLog('warning', 'Rejected: template_id missing. Raw body length=' . strlen((string)$this->request->getBody()));
            return $this->failValidationErrors('template_id is required');
        }

        // Backward compatibility for simple array of IDs
        if (isset($json->customer_ids) && is_array($json->customer_ids)) {
            $recipients = [];
            foreach ($json->customer_ids as $cid) {
                $recipients[] = ['id' => $cid];
            }
        } elseif (isset($json->recipients) && is_array($json->recipients)) {
            $recipients = $json->recipients;
        } else {
            $this->sendLog('warning', 'Rejected: recipients/customer_ids missing');
            return $this->failValidationErrors('recipients or customer_ids are required');
        }

        $this->sendLog('info', 'Request: template_id=' . $json->template_id
            . ' recipients=' . count($recipients)
            . ' has_xls_import=' . (!empty($json->xls_import->has_import) ? 'yes' : 'no'));

        $db = \Config\Database::connect();

        // Use user's LINE settings instead of global settings
        $accessToken = $user['line_channel_access_token'] ?? '';

        if (empty($accessToken)) {
            $this->sendLog('warning', 'Rejected: LINE access token not configured');
            return $this->fail('LINE API 尚未設定，請先至個人設定頁面填寫 Channel Access Token', 400);
        }

        // Pre-flight: a LINE Channel Access Token is a long JWT-like string.
        // A value this short is almost certainly a Channel Secret pasted by mistake.
        $tokenLooksInvalid = strlen(trim($accessToken)) < 100;
        if ($tokenLooksInvalid) {
            $this->sendLog('warning', 'Access token looks invalid (length=' . strlen(trim($accessToken)) . ', expected >= 100)');
        }

        // Verify template belongs to this user
        $template = $db->table('templates')->where('id', $json->template_id)->where('user_id', $userId)->get()->getRowArray();

        if (!$template) {
            $this->sendLog('warning', "Rejected: template {$json->template_id} not found for user {$userId}");
            return $this->failNotFound('Template not found');
        }

        // ── 範本附帶的媒體 ────────────────────────────────────────────────
        // media_json 是有序媒體 id 陣列，對每位收件人都相同，先解析並驗證一次。
        // 舊範本沒有 media_json（NULL），mediaIds 為空，行為與改動前完全相同。
        $templateMediaIds = MediaService::mediaIdsFromTemplate($template['media_json'] ?? null);
        if (count($templateMediaIds) > MediaService::MAX_PER_TEMPLATE) {
            return $this->fail('範本附加的媒體超過 ' . MediaService::MAX_PER_TEMPLATE . ' 個，請先調整範本', 400);
        }

        $mediaMessages  = [];
        $mediaSnapshot  = [];
        $mediaHash      = MediaService::mediaHash($templateMediaIds);
        $templateContent = (string) ($template['content'] ?? '');

        if (trim($templateContent) === '' && $templateMediaIds === []) {
            return $this->fail('此範本沒有文字也沒有媒體，請先編輯範本後再發送', 400);
        }

        if ($templateMediaIds !== []) {
            try {
                $mediaRows = MediaService::resolveOwned($userId, $templateMediaIds);
            } catch (\RuntimeException $e) {
                $this->sendLog('warning', 'Rejected: template media missing: ' . $e->getMessage());
                return $this->fail('範本附帶的媒體已不存在，請重新編輯範本後再發送', 400);
            }

            if (!MediaService::isConfigured()) {
                $this->sendLog('warning', 'Rejected: template has media but the media base URL is not configured (settings.media_base_url / app.mediaBaseURL)');
                return $this->fail('範本包含圖片或影片，但尚未設定媒體公開網址（必須為 https），LINE 無法下載媒體，已拒絕發送。請管理員到「設定」頁的「媒體公開網址」設定後再試。', 400);
            }

            foreach ($mediaRows as $media) {
                if (empty($media['preview_path'])) {
                    $this->sendLog('warning', 'Rejected: media id=' . $media['id'] . ' has no preview_path');
                    return $this->fail('範本附帶的媒體缺少預覽圖，請重新上傳該媒體', 400);
                }

                $mediaMessages[] = [
                    'type'                => $media['type'] === 'video' ? 'video' : 'image',
                    'originalContentUrl' => MediaService::urlFor($media['original_path']),
                    'previewImageUrl'    => MediaService::urlFor($media['preview_path']),
                ];
            }

            $mediaSnapshot = MediaService::snapshot($mediaRows);
            $this->sendLog('info', 'Template media: ids=' . implode(',', $templateMediaIds)
                . ' media_hash=' . $mediaHash);
        }
        // ─────────────────────────────────────────────────────────────────

        $sentCount     = 0;
        $skippedCount  = 0;
        $abortedCount  = 0;     // 月額度用完後未送出的筆數
        $quotaExceeded = false; // LINE 回 429 monthly limit 後，其餘收件人不再呼叫 LINE
        $errors        = [];
        $logRecipients = [];
        $duplicateLogs = [];

        // Global variables from request
        $globalVariables = $json->variables ?? [];

        // Today's boundaries for deduplication
        $todayStart = date('Y-m-d 00:00:00');
        $todayEnd   = date('Y-m-d 23:59:59');

        foreach ($recipients as $recipient) {
            $cid = $recipient->id ?? $recipient['id'] ?? null;
            if (!$cid) continue;

            // Per-recipient variables
            $recipientVariables = $recipient->variables ?? $recipient['variables'] ?? [];
            $isFromXls          = (bool)($recipient->is_from_xls ?? $recipient['is_from_xls'] ?? false);

            // Merge variables: Recipient overrides Global
            $finalVariables = array_merge((array)$globalVariables, (array)$recipientVariables);

            // Verify customer belongs to this user
            $customer = $db->table('customers')->where('id', $cid)->where('user_id', $userId)->get()->getRowArray();
            if (!$customer) {
                $this->sendLog('warning', "Customer {$cid} not found for user {$userId}, skipped");
            }
            if ($customer) {
                // Replace variables - use custom_name or get display_name from line_users
                $lineUser = $db->table('line_users')->where('line_uid', $customer['line_uid'])->where('user_id', $userId)->get()->getRowArray();
                $displayName = $customer['custom_name'] ?: ($lineUser['display_name'] ?? 'Customer');

                $content = (string) ($template['content'] ?? '');

                // 1. Replace System Variable {{name}}
                $content = str_replace('{{name}}', $displayName, $content);

                // 2. Replace User Variables
                foreach ($finalVariables as $key => $value) {
                    $content = str_replace('{{' . $key . '}}', $value, $content);
                }

                // ── Deduplication check ─────────────────────────────────────
                // 同客戶、同一天、同文字＋同媒體才視為重複。
                // media_hash 為 NULL 代表沒有媒體，沿用舊資料「只比對文字」的行為。
                $dedupQuery = $db->table('messages')
                    ->select('id, created_at')
                    ->where('user_id', $userId)
                    ->where('customer_id', $customer['id'])
                    ->where('content', $content)
                    ->where('sender', 'system')
                    ->where('created_at >=', $todayStart)
                    ->where('created_at <=', $todayEnd);

                if ($mediaHash === null) {
                    $dedupQuery->where('media_hash', null);
                } else {
                    $dedupQuery->where('media_hash', $mediaHash);
                }

                $existingMsg = $dedupQuery->limit(1)->get()->getRowArray();

                if ($existingMsg) {
                    $skippedCount++;
                    $duplicateLogs[] = [
                        'user_id'          => $userId,
                        'send_log_id'      => null, // will back-fill after send_log insert
                        'customer_id'      => $customer['id'],
                        'customer_name'    => $displayName,
                        'line_uid'         => $customer['line_uid'],
                        'template_name'    => $template['name'],
                        'message_content'  => $content,
                        'original_sent_at' => $existingMsg['created_at'],
                        'created_at'       => date('Y-m-d H:i:s'),
                    ];
                    continue; // skip sending
                }
                // ───────────────────────────────────────────────────────────

                // 月額度已用完：後續每一筆都必然失敗，直接標記未送出，不再呼叫 LINE
                if ($quotaExceeded) {
                    $abortedCount++;
                    $logRecipients[] = [
                        'customer_id'          => $customer['id'],
                        'customer_name'        => $displayName,
                        'line_uid'             => $customer['line_uid'],
                        'final_variables_json' => json_encode((array)$recipientVariables, JSON_UNESCAPED_UNICODE),
                        'is_xls_matched'       => $isFromXls ? 1 : 0,
                        'message_content'      => $content,
                        'sent_success'         => 0,
                        'http_code'            => null,
                        'error_message'        => self::ABORTED_MESSAGE,
                        'error_detail'         => null,
                        'created_at'           => date('Y-m-d H:i:s'),
                    ];
                    continue;
                }

                // LINE push：文字（可空）＋媒體（最多 4 則），合計 ≤ 5
                $lineMessages = [];
                if (trim($content) !== '') {
                    $lineMessages[] = ['type' => 'text', 'text' => $content];
                }
                foreach ($mediaMessages as $mediaMessage) {
                    $lineMessages[] = $mediaMessage;
                }

                // Call LINE Message API
                $lineResult = $this->sendLineMessages($accessToken, $customer['line_uid'], $lineMessages);

                $success = $lineResult['success'];

                // 只記錄真正送達的訊息：messages 是上方去重檢查的依據，
                // 失敗也寫入的話（例如 LINE 429 額度用完），補救後重發會被誤判為「今日已發送」。
                // 失敗明細仍保存在 send_log_recipients。
                if ($success) {
                    $db->table('messages')->insert([
                        'user_id' => $userId,
                        'customer_id' => $customer['id'],
                        'sender' => 'system',
                        'content' => $content,
                        'media_hash' => $mediaHash,
                        'created_at' => date('Y-m-d H:i:s')
                    ]);
                }

                // If the token is structurally invalid, make every failure say so explicitly.
                $errMsg    = $lineResult['error'] ?? null;
                $errDetail = $lineResult['detail'] ?? null;
                if (!$success && $tokenLooksInvalid) {
                    $errMsg = 'Channel Access Token 疑似填錯（長度過短，可能貼成 Channel Secret）。' . ($errMsg ? ' 原始錯誤：' . $errMsg : '');
                }

                if ($success) {
                    $sentCount++;
                } else {
                    $errors[] = "Failed to send to {$customer['custom_name']}: {$errMsg}";
                    $this->sendLog('error', "LINE push failed: customer_id={$customer['id']} line_uid={$customer['line_uid']}"
                        . ' http_code=' . ($lineResult['http_code'] ?? '?') . " error={$errMsg} detail=" . mb_substr((string)$errDetail, 0, 500));

                    if (!empty($lineResult['quota_exceeded'])) {
                        $quotaExceeded = true;
                        $this->sendLog('warning', 'LINE monthly quota exceeded; remaining recipients will be marked as not sent');
                    }
                }

                $processed = $sentCount + count($errors) + $skippedCount;
                if ($processed % 50 === 0) {
                    $this->sendLog('info', "Progress: {$processed}/" . count($recipients)
                        . " sent={$sentCount} failed=" . count($errors) . " skipped={$skippedCount}");
                }

                // Collect data for send_log_recipients
                $logRecipients[] = [
                    'customer_id'          => $customer['id'],
                    'customer_name'        => $displayName,
                    'line_uid'             => $customer['line_uid'],
                    'final_variables_json' => json_encode((array)$recipientVariables, JSON_UNESCAPED_UNICODE),
                    'is_xls_matched'       => $isFromXls ? 1 : 0,
                    'message_content'      => $content,
                    'sent_success'         => $success ? 1 : 0,
                    'http_code'            => $lineResult['http_code'] ?? null,
                    'error_message'        => $success ? null : mb_substr((string)$errMsg, 0, 500),
                    'error_detail'         => $success ? null : mb_substr((string)$errDetail, 0, 5000),
                    'created_at'           => date('Y-m-d H:i:s'),
                ];
            }
        }

        $this->sendLog('info', 'LINE loop finished: sent=' . $sentCount . ' failed=' . count($errors)
            . ' skipped=' . $skippedCount . ' aborted=' . $abortedCount . '; writing send_logs ...');

        // Create send_log record
        $xlsImport = $json->xls_import ?? null;
        $db->table('send_logs')->insert([
            'user_id'               => $userId,
            'template_id'           => $template['id'],
            'template_name'         => $template['name'],
            'template_content'      => $template['content'],
            'template_media_json'   => $mediaSnapshot !== [] ? json_encode($mediaSnapshot, JSON_UNESCAPED_UNICODE) : null,
            'variable_defaults_json' => json_encode((array)$globalVariables, JSON_UNESCAPED_UNICODE),
            'recipients_selected'   => count($recipients),
            'recipients_sent'       => $sentCount,
            'recipients_skipped'    => $skippedCount,
            'has_xls_import'        => ($xlsImport && !empty($xlsImport->has_import)) ? 1 : 0,
            'xls_matched_count'     => (int)($xlsImport->matched_count ?? 0),
            'xls_not_matched_count' => (int)($xlsImport->not_matched_customer_count ?? 0),
            'xls_not_found_count'   => (int)($xlsImport->not_found_count ?? 0),
            'xls_not_found_names'   => json_encode($xlsImport->not_found_names ?? [], JSON_UNESCAPED_UNICODE),
            'created_at'            => $sendStartedAt,
        ]);
        $sendLogId = $db->insertID();

        // Batch insert send_log_recipients
        if (!empty($logRecipients)) {
            foreach ($logRecipients as &$r) {
                $r['send_log_id'] = $sendLogId;
            }
            try {
                $db->table('send_log_recipients')->insertBatch($logRecipients);
            } catch (\Throwable $e) {
                // Messages were ALREADY pushed to LINE at this point; only the audit log failed.
                // (e.g. migration not run → Unknown column 'http_code')
                $this->sendLog('error', "send_log_recipients insert FAILED (send_log_id={$sendLogId}, messages already sent): " . $e->getMessage());
                throw $e;
            }
        }

        // Batch insert duplicate logs (back-fill send_log_id)
        if (!empty($duplicateLogs)) {
            foreach ($duplicateLogs as &$dl) {
                $dl['send_log_id'] = $sendLogId;
            }
            try {
                $db->table('send_duplicate_logs')->insertBatch($duplicateLogs);
            } catch (\Throwable $e) {
                $this->sendLog('error', "send_duplicate_logs insert FAILED (send_log_id={$sendLogId}): " . $e->getMessage());
                throw $e;
            }
        }

        $message = "成功發送給 $sentCount 位客戶";
        if ($skippedCount > 0) {
            $message .= "，略過 $skippedCount 筆（今日已發送相同內容）";
        }

        // Summarise the dominant failure reason so the caller knows what to fix.
        $failedCount = 0;
        $reasonCount = [];
        foreach ($logRecipients as $r) {
            if (!$r['sent_success'] && $r['error_message'] !== self::ABORTED_MESSAGE) {
                $failedCount++;
                $key = 'HTTP ' . ($r['http_code'] ?? '?');
                $reasonCount[$key] = ($reasonCount[$key] ?? 0) + 1;
            }
        }
        if ($failedCount > 0) {
            arsort($reasonCount);
            $topReason = array_key_first($reasonCount);
            $message .= "，$failedCount 筆失敗（主要為 {$topReason}，詳見發送紀錄）";
        }
        if ($abortedCount > 0) {
            $message .= "，$abortedCount 筆因額度不足未送出";
        }

        $notSent = $failedCount + $abortedCount;
        // success: 全部送達或略過；partial: 有送達也有未送達；failed: 一筆都沒送達
        if ($notSent === 0) {
            $status = 'success';
        } elseif ($sentCount > 0) {
            $status = 'partial';
        } else {
            $status = 'failed';
        }

        $quotaNotice = null;
        if ($quotaExceeded) {
            $quotaNotice = "LINE 官方帳號本月的推播訊息額度已用完，共 {$notSent} 位客戶未收到通知。"
                . '請至 LINE Official Account Manager 升級方案或加購訊息則數，或等待下個月額度重置後再重新發送。';
        }

        $this->sendLog('info', "========== Send Finished ========== send_log_id={$sendLogId} {$message}"
            . ' reasons=' . json_encode($reasonCount));

        return $this->respond([
            'request_id'     => $this->sendReqId,
            'success'        => $status === 'success',
            'status'         => $status,
            'quota_exceeded' => $quotaExceeded,
            'quota_notice'   => $quotaNotice,
            'aborted_count'  => $abortedCount,
            'sent_count'     => $sentCount,
            'skipped_count'  => $skippedCount,
            'failed_count'   => $failedCount,
            'failure_reasons' => $reasonCount,
            'message'        => $message,
            'errors'         => $errors
        ]);
    }


    public function importPreview()
    {
        $userId = $this->getCurrentUserId();

        log_message('info', '[Import XLS] ========== Import Preview Started ==========');
        log_message('info', '[Import XLS] User ID: ' . ($userId ?? 'NULL'));

        if (!$userId) {
            log_message('error', '[Import XLS] FAILED: Unauthorized - No valid user ID');
            return $this->failUnauthorized();
        }

        // Log request info
        log_message('debug', '[Import XLS] Request Method: ' . $this->request->getMethod());
        log_message('debug', '[Import XLS] Content-Type: ' . $this->request->getHeaderLine('Content-Type'));

        $file = $this->request->getFile('file');

        // Detailed file validation logging
        if (!$file) {
            log_message('error', '[Import XLS] FAILED: No file in request. Available files: ' . json_encode(array_keys($this->request->getFiles() ?? [])));
            return $this->failValidationErrors('請上傳有效的檔案');
        }

        log_message('info', '[Import XLS] File received: ' . json_encode([
            'name' => $file->getName(),
            'originalName' => $file->getClientName(),
            'size' => $file->getSize(),
            'mimeType' => $file->getMimeType(),
            'extension' => $file->getExtension(),
            'tempPath' => $file->getTempName(),
            'isValid' => $file->isValid(),
            'error' => $file->getError(),
            'errorString' => $file->getErrorString()
        ], JSON_UNESCAPED_UNICODE));

        if (!$file->isValid()) {
            log_message('error', '[Import XLS] FAILED: File validation failed - Error: ' . $file->getErrorString() . ' (Code: ' . $file->getError() . ')');
            return $this->failValidationErrors('檔案上傳失敗：' . $file->getErrorString());
        }

        // Check file extension
        $allowedExtensions = ['xls', 'xlsx'];
        $extension = strtolower($file->getExtension());
        if (!in_array($extension, $allowedExtensions)) {
            log_message('error', '[Import XLS] FAILED: Invalid file extension: ' . $extension);
            return $this->failValidationErrors('請上傳 XLS 或 XLSX 格式的檔案');
        }

        // 限制檔案大小，避免特製的大檔案耗盡記憶體
        $maxBytes = 10 * 1024 * 1024;
        if ($file->getSize() > $maxBytes) {
            log_message('error', '[Import XLS] FAILED: File too large: ' . $file->getSize() . ' bytes');
            return $this->failValidationErrors('檔案大小不可超過 10MB');
        }

        try {
            log_message('debug', '[Import XLS] Loading spreadsheet from: ' . $file->getTempName());

            // 只允許 Xlsx / Xls reader：IOFactory::load() 會依檔案內容自動選 reader，
            // 不限制的話 ODS、Gnumeric、SpreadsheetML 等 reader 也能被上傳檔案觸發
            $tempPath = $file->getTempName();
            $allowedReaders = [
                \PhpOffice\PhpSpreadsheet\IOFactory::READER_XLSX,
                \PhpOffice\PhpSpreadsheet\IOFactory::READER_XLS,
            ];
            try {
                $readerType = \PhpOffice\PhpSpreadsheet\IOFactory::identify($tempPath, $allowedReaders);
            } catch (\PhpOffice\PhpSpreadsheet\Reader\Exception $e) {
                log_message('error', '[Import XLS] FAILED: File content is not XLS/XLSX: ' . $e->getMessage());
                return $this->failValidationErrors('檔案內容不是有效的 XLS 或 XLSX 格式');
            }
            log_message('debug', '[Import XLS] Reader type: ' . $readerType);

            $spreadsheet = \PhpOffice\PhpSpreadsheet\IOFactory::createReader($readerType)->load($tempPath);
            $worksheet = $spreadsheet->getActiveSheet();
            $rows = $worksheet->toArray();

            log_message('info', '[Import XLS] Spreadsheet loaded successfully. Total rows: ' . count($rows));

            if (empty($rows)) {
                log_message('error', '[Import XLS] FAILED: Spreadsheet is empty');
                return $this->failValidationErrors('檔案為空');
            }

            // Row 0 is Headers
            $headers = $rows[0];
            log_message('info', '[Import XLS] Headers detected: ' . json_encode($headers, JSON_UNESCAPED_UNICODE));

            $db = \Config\Database::connect();
            $matched = [];
            $notFound = [];
            $emptyRows = 0;

            // Loop from row 1
            for ($i = 1; $i < count($rows); $i++) {
                $row = $rows[$i];
                $name = trim($row[0] ?? ''); // Column A is name

                if (empty($name)) {
                    $emptyRows++;
                    continue;
                }

                // Only match customers belonging to this user
                $customer = $db->table('customers')
                    ->where('custom_name', $name)
                    ->where('user_id', $userId)
                    ->get()->getRowArray();

                if ($customer) {
                    // Create an associated array for this row using headers
                    $rowData = [];
                    foreach ($headers as $index => $header) {
                        // Skip empty headers
                        if (!empty($header)) {
                            $rowData[$header] = $row[$index] ?? '';
                        }
                    }

                    $matched[] = [
                        'id' => $customer['id'],
                        'custom_name' => $customer['custom_name'],
                        'line_uid' => $customer['line_uid'],
                        'row_data' => $rowData // Include raw data for variable mapping
                    ];
                } else {
                    $notFound[] = $name;
                }
            }

            log_message('info', '[Import XLS] Processing complete: ' . json_encode([
                'total_rows' => count($rows) - 1,
                'empty_rows' => $emptyRows,
                'matched_count' => count($matched),
                'not_found_count' => count(array_unique($notFound)),
                'not_found_names' => array_values(array_unique($notFound))
            ], JSON_UNESCAPED_UNICODE));

            log_message('info', '[Import XLS] ========== Import Preview Completed Successfully ==========');

            return $this->respond([
                'headers' => array_filter($headers), // Return headers for frontend selection
                'matched' => $matched,
                'not_found' => array_values(array_unique($notFound))
            ]);
        } catch (\PhpOffice\PhpSpreadsheet\Reader\Exception $e) {
            log_message('error', '[Import XLS] Spreadsheet Reader Error: ' . $e->getMessage());
            log_message('error', '[Import XLS] Stack trace: ' . $e->getTraceAsString());
            return $this->fail('無法讀取檔案格式：' . $e->getMessage(), 400);
        } catch (\Throwable $e) {
            log_message('error', '[Import XLS] Unexpected Error: ' . $e->getMessage());
            log_message('error', '[Import XLS] Exception class: ' . get_class($e));
            log_message('error', '[Import XLS] Stack trace: ' . $e->getTraceAsString());
            return $this->fail('讀取檔案出錯：' . $e->getMessage(), 400);
        }
    }

    /**
     * Download not found customers as Excel file
     */
    public function downloadNotFoundCustomers()
    {
        $userId = $this->getCurrentUserId();

        log_message('info', '[Download Not Found] ========== Download Started ==========');
        log_message('info', '[Download Not Found] User ID: ' . ($userId ?? 'NULL'));

        if (!$userId) {
            log_message('error', '[Download Not Found] FAILED: Unauthorized - No valid user ID');
            return $this->failUnauthorized();
        }

        $json = $this->request->getJSON();

        // Log the received data for debugging
        log_message('debug', '[Download Not Found] Received JSON: ' . json_encode($json, JSON_UNESCAPED_UNICODE));

        if (!$json) {
            log_message('error', '[Download Not Found] FAILED: No JSON data received');
            return $this->failValidationErrors('未收到資料');
        }

        if (!isset($json->headers) || !isset($json->not_found)) {
            log_message('error', '[Download Not Found] FAILED: Missing required data. Headers: ' . (isset($json->headers) ? 'OK' : 'MISSING') . ', NotFound: ' . (isset($json->not_found) ? 'OK' : 'MISSING'));
            return $this->failValidationErrors('缺少必要資料');
        }

        $headers = $json->headers;
        $notFoundNames = $json->not_found;

        if (empty($notFoundNames)) {
            log_message('error', '[Download Not Found] FAILED: No not found names provided');
            return $this->failValidationErrors('沒有未匹配的客戶');
        }

        try {
            log_message('info', '[Download Not Found] Creating spreadsheet with ' . count($notFoundNames) . ' not found customers');

            // Create new spreadsheet
            $spreadsheet = new \PhpOffice\PhpSpreadsheet\Spreadsheet();
            $worksheet = $spreadsheet->getActiveSheet();

            // Set headers (first row)
            $columnIndex = 1;
            foreach ($headers as $header) {
                $columnLetter = \PhpOffice\PhpSpreadsheet\Cell\Coordinate::stringFromColumnIndex($columnIndex);
                $cellCoordinate = $columnLetter . '1';

                // Set value
                $worksheet->setCellValue($cellCoordinate, $header);

                // Style header row
                $worksheet->getStyle($cellCoordinate)->getFont()->setBold(true);
                $worksheet->getStyle($cellCoordinate)->getFill()
                    ->setFillType(\PhpOffice\PhpSpreadsheet\Style\Fill::FILL_SOLID)
                    ->getStartColor()->setARGB('FFE0E0E0');

                $columnIndex++;
            }

            // Add not found customer names (starting from row 2)
            $rowIndex = 2;
            foreach ($notFoundNames as $name) {
                $worksheet->setCellValue('A' . $rowIndex, $name);
                $rowIndex++;
            }

            // Auto-size columns
            foreach (range(1, count($headers)) as $col) {
                $columnLetter = \PhpOffice\PhpSpreadsheet\Cell\Coordinate::stringFromColumnIndex($col);
                $worksheet->getColumnDimension($columnLetter)->setAutoSize(true);
            }

            // Generate filename with timestamp
            $filename = '未匹配客戶_' . date('YmdHis') . '.xlsx';
            $encodedFilename = rawurlencode($filename);

            log_message('info', '[Download Not Found] Spreadsheet created successfully. Filename: ' . $filename);

            // Set headers for download
            header('Content-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
            // Use both filename (fallback) and filename* (UTF-8 support)
            header('Content-Disposition: attachment; filename="' . $encodedFilename . '"; filename*=UTF-8\'\'' . $encodedFilename);
            header('Cache-Control: max-age=0');
            header('Access-Control-Expose-Headers: Content-Disposition'); // Ensure frontend can read this header

            // Write to output
            $writer = new \PhpOffice\PhpSpreadsheet\Writer\Xlsx($spreadsheet);
            $writer->save('php://output');

            log_message('info', '[Download Not Found] ========== Download Completed Successfully ==========');
            exit;
        } catch (\Throwable $e) {
            log_message('error', '[Download Not Found] Unexpected Error: ' . $e->getMessage());
            log_message('error', '[Download Not Found] Exception class: ' . get_class($e));
            log_message('error', '[Download Not Found] Stack trace: ' . $e->getTraceAsString());
            return $this->fail('生成檔案出錯：' . $e->getMessage(), 400);
        }
    }

    /**
     * Send one or more messages via LINE Messaging API push endpoint.
     *
     * $messages is the LINE message object list: an optional text message
     * followed by image/video messages (max 5 objects per push).
     *
     * Always returns a diagnostic-rich array:
     *   success   bool
     *   http_code int   (0 = connection/curl failure, never reached LINE)
     *   error     string short human-readable reason
     *   detail    string full response body / curl error (for error_detail column)
     */
    private function sendLineMessages(string $accessToken, string $lineUserId, array $messages): array
    {
        $url = 'https://api.line.me/v2/bot/message/push';

        if ($messages === []) {
            return [
                'success'   => false,
                'http_code' => 0,
                'error'     => '沒有可發送的訊息內容（文字與媒體皆為空）',
                'detail'    => 'empty messages array',
            ];
        }

        if (count($messages) > 5) {
            return [
                'success'   => false,
                'http_code' => 0,
                'error'     => 'LINE 單次 push 最多只能包含 5 則訊息（文字＋媒體）',
                'detail'    => 'messages count=' . count($messages),
            ];
        }

        $data = [
            'to' => $lineUserId,
            'messages' => array_values($messages)
        ];

        $ch = curl_init($url);
        curl_setopt($ch, CURLOPT_POST, true);
        curl_setopt($ch, CURLOPT_HTTPHEADER, [
            'Content-Type: application/json',
            'Authorization: Bearer ' . $accessToken
        ]);
        curl_setopt($ch, CURLOPT_POSTFIELDS, json_encode($data));
        curl_setopt($ch, CURLOPT_RETURNTRANSFER, true);
        curl_setopt($ch, CURLOPT_CONNECTTIMEOUT, 5);
        curl_setopt($ch, CURLOPT_TIMEOUT, 15);

        $response  = curl_exec($ch);
        $httpCode  = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
        $curlErrNo = curl_errno($ch);
        $curlErr   = curl_error($ch);
        curl_close($ch);

        // ── Connection-level failure: request never reached LINE ─────────────
        if ($response === false || $curlErrNo !== 0) {
            return [
                'success'   => false,
                'http_code' => 0,
                'error'     => '無法連線至 LINE API（後端主機對外網路異常）：' . ($curlErr ?: 'unknown curl error'),
                'detail'    => "curl_errno={$curlErrNo}; curl_error={$curlErr}",
            ];
        }

        if ($httpCode === 200) {
            return [
                'success'   => true,
                'http_code' => 200,
                'error'     => null,
                'detail'    => null,
            ];
        }

        // ── LINE returned a non-200 response ────────────────────────────────
        $body    = json_decode($response, true);
        $apiMsg  = $body['message'] ?? 'Unknown error';
        // LINE often nests field-level problems in details[].property / details[].message
        if (!empty($body['details']) && is_array($body['details'])) {
            $parts = [];
            foreach ($body['details'] as $d) {
                $parts[] = trim(($d['property'] ?? '') . ' ' . ($d['message'] ?? ''));
            }
            if ($parts) {
                $apiMsg .= '（' . implode('; ', $parts) . '）';
            }
        }

        // 429 有兩種：月額度用完（message 為 "You have reached your monthly limit."）與短時間限流
        $quotaExceeded = $httpCode === 429 && stripos((string)($body['message'] ?? ''), 'monthly limit') !== false;

        // Map the common status codes to an actionable hint.
        $hint = match ($httpCode) {
            400 => 'line_uid 無效或對方未加官方帳號為好友／已封鎖；若訊息含圖片或影片，請確認媒體網址可公開存取，且格式與大小符合 LINE 限制',
            401 => 'Channel Access Token 無效、過期或被撤銷',
            403 => '此 Channel 沒有推播權限（方案或權限設定問題）',
            429 => $quotaExceeded ? '已達 LINE 推播訊息額度上限' : 'LINE 發送頻率過高（限流），請稍後重試',
            500, 502, 503 => 'LINE 伺服器暫時異常，可稍後重試',
            default => '',
        };

        return [
            'success'   => false,
            'http_code' => $httpCode,
            'error'     => "HTTP {$httpCode}: {$apiMsg}" . ($hint ? " — {$hint}" : ''),
            'quota_exceeded' => $quotaExceeded,
            'detail'    => is_string($response) ? mb_substr($response, 0, 2000) : json_encode($body, JSON_UNESCAPED_UNICODE),
        ];
    }
}
