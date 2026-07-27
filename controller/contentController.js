const mongoose = require('mongoose');
const asyncHandler = require('../utils/asyncHandler');
const ScheduledContent = require('../model/scheduledContent');

/**
 * @function scheduleContent
 * @description Creates a piece of content scheduled to auto-publish at a future UTC time.
 * @param {Object} req - Express request object
 * @param {Object} res - Express response object
 * @returns {Promise<void>}
 */
const scheduleContent = asyncHandler(async (req, res) => {
    const { caption, mediaUrl, scheduledAt, timezone } = req.body || {};

    if (!caption || typeof caption !== 'string' || !caption.trim()) {
        return res.status(400).json({ success: false, message: 'Caption is required' });
    }

    if (!scheduledAt) {
        return res.status(400).json({ success: false, message: 'scheduledAt is required' });
    }

    // scheduledAt is expected as an ISO string; the client is responsible for
    // converting the creator's local picker time to an ISO/UTC timestamp
    // before sending it (e.g. `new Date(localValue).toISOString()`), so the
    // server only ever stores and compares UTC instants.
    const scheduledDate = new Date(scheduledAt);
    if (Number.isNaN(scheduledDate.getTime())) {
        return res.status(400).json({ success: false, message: 'scheduledAt must be a valid date' });
    }

    if (scheduledDate.getTime() <= Date.now()) {
        return res.status(400).json({ success: false, message: 'scheduledAt must be in the future' });
    }

    const content = await ScheduledContent.create({
        userId: req.user.id,
        caption: caption.trim(),
        mediaUrl: mediaUrl || undefined,
        timezone: timezone || 'UTC',
        scheduledAt: scheduledDate,
        status: 'scheduled',
    });

    return res.status(201).json({ success: true, content });
});

/**
 * @function listScheduledContent
 * @description Lists the signed-in creator's scheduled and published content, newest first.
 * @param {Object} req - Express request object
 * @param {Object} res - Express response object
 * @returns {Promise<void>}
 */
const listScheduledContent = asyncHandler(async (req, res) => {
    const items = await ScheduledContent.find({ userId: req.user.id })
        .sort({ scheduledAt: -1 })
        .lean();

    return res.json({ success: true, items });
});

/**
 * @function cancelScheduledContent
 * @description Cancels a piece of content that hasn't published yet.
 * @param {Object} req - Express request object
 * @param {Object} res - Express response object
 * @returns {Promise<void>}
 */
const cancelScheduledContent = asyncHandler(async (req, res) => {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
        return res.status(400).json({ success: false, message: 'Invalid content id' });
    }

    const content = await ScheduledContent.findOne({ _id: req.params.id, userId: req.user.id });

    if (!content) {
        return res.status(404).json({ success: false, message: 'Scheduled content not found' });
    }

    if (content.status !== 'scheduled') {
        return res.status(400).json({ success: false, message: `Cannot cancel content with status "${content.status}"` });
    }

    content.status = 'cancelled';
    await content.save();

    return res.json({ success: true, content });
});

const VALID_PLATFORMS = ['instagram', 'youtube', 'twitter', 'tiktok'];

/**
 * @function parseCSVLine
 * @description Parses a single CSV line respecting quoted fields.
 */
function parseCSVLine(line) {
    const result = [];
    let current = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (inQuotes) {
            if (ch === '"' && line[i + 1] === '"') {
                current += '"';
                i++;
            } else if (ch === '"') {
                inQuotes = false;
            } else {
                current += ch;
            }
        } else {
            if (ch === '"') {
                inQuotes = true;
            } else if (ch === ',') {
                result.push(current.trim());
                current = '';
            } else {
                current += ch;
            }
        }
    }
    result.push(current.trim());
    return result;
}

/**
 * @function bulkScheduleContent
 * @description Accepts a CSV file upload, validates all rows, and imports scheduled posts.
 * CSV columns: caption, media_url, scheduled_time, account_id, platform
 */
const bulkScheduleContent = asyncHandler(async (req, res) => {
    if (!req.file) {
        return res.status(400).json({ success: false, message: 'CSV file is required' });
    }

    const fs = require('fs');
    const content = fs.readFileSync(req.file.path, 'utf-8');
    fs.unlinkSync(req.file.path);

    const lines = content.split(/\r?\n/).filter(line => line.trim());
    if (lines.length < 2) {
        return res.status(400).json({ success: false, message: 'CSV must have a header row and at least one data row' });
    }

    const header = parseCSVLine(lines[0]).map(h => h.toLowerCase().replace(/\s+/g, '_'));
    const requiredCols = ['caption', 'scheduled_time'];
    const missingCols = requiredCols.filter(col => !header.includes(col));
    if (missingCols.length > 0) {
        return res.status(400).json({ success: false, message: `Missing required CSV columns: ${missingCols.join(', ')}` });
    }

    const captionIdx = header.indexOf('caption');
    const mediaUrlIdx = header.indexOf('media_url');
    const scheduledTimeIdx = header.indexOf('scheduled_time');
    const accountIdIdx = header.indexOf('account_id');
    const platformIdx = header.indexOf('platform');

    const results = { success: 0, errors: [], rows: [] };

    for (let i = 1; i < lines.length; i++) {
        const rowNum = i + 1;
        const cols = parseCSVLine(lines[i]);

        const caption = cols[captionIdx];
        const scheduledTime = cols[scheduledTimeIdx];
        const mediaUrl = mediaUrlIdx >= 0 ? cols[mediaUrlIdx] : '';
        const accountId = accountIdIdx >= 0 ? cols[accountIdIdx] : '';
        const platform = platformIdx >= 0 ? cols[platformIdx] : '';

        if (!caption) {
            results.errors.push({ row: rowNum, error: 'Caption is required' });
            continue;
        }

        if (!scheduledTime) {
            results.errors.push({ row: rowNum, error: 'scheduled_time is required' });
            continue;
        }

        const scheduledDate = new Date(scheduledTime);
        if (Number.isisNaN(scheduledDate.getTime())) {
            results.errors.push({ row: rowNum, error: 'Invalid scheduled_time date' });
            continue;
        }

        if (scheduledDate.getTime() <= Date.now()) {
            results.errors.push({ row: rowNum, error: 'scheduled_time must be in the future' });
            continue;
        }

        if (platform && !VALID_PLATFORMS.includes(platform)) {
            results.errors.push({ row: rowNum, error: `Invalid platform "${platform}". Must be one of: ${VALID_PLATFORMS.join(', ')}` });
            continue;
        }

        if (accountId && !mongoose.Types.ObjectId.isValid(accountId)) {
            results.errors.push({ row: rowNum, error: 'Invalid account_id format' });
            continue;
        }

        try {
            await ScheduledContent.create({
                userId: req.user.id,
                caption: caption.trim(),
                mediaUrl: mediaUrl || undefined,
                timezone: 'UTC',
                scheduledAt: scheduledDate,
                accountId: accountId || undefined,
                platform: platform || undefined,
                status: 'scheduled',
            });
            results.success++;
        } catch (err) {
            results.errors.push({ row: rowNum, error: err.message });
        }
    }

    return res.status(201).json({
        success: true,
        message: `Import complete: ${results.success} scheduled, ${results.errors.length} errors`,
        imported: results.success,
        errors: results.errors,
    });
});

module.exports = { scheduleContent, listScheduledContent, cancelScheduledContent, bulkScheduleContent };
