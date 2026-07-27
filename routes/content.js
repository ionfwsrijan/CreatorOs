const express = require('express');
const router = express.Router();
const multer = require('multer');
const os = require('os');
const {
    scheduleContent,
    listScheduledContent,
    cancelScheduledContent,
    bulkScheduleContent,
} = require('../controller/contentController');

const csvUpload = multer({
    storage: multer.diskStorage({
        destination: (req, file, cb) => cb(null, os.tmpdir()),
        filename: (req, file, cb) => cb(null, `bulk-schedule-${Date.now()}-${file.originalname}`),
    }),
    limits: { fileSize: 5 * 1024 * 1024 },
    fileFilter: (req, file, cb) => {
        if (file.mimetype === 'text/csv' || file.originalname.endsWith('.csv')) {
            cb(null, true);
        } else {
            cb(new Error('Only CSV files are allowed'), false);
        }
    },
});

/**
 * @swagger
 * /schedule:
 *   post:
 *     summary: Schedule content for future publishing
 *     description: Creates a piece of content scheduled to auto-publish at a future UTC time.
 *     responses:
 *       201:
 *         description: Content scheduled successfully
 *       400:
 *         description: Bad request
 *       401:
 *         description: Unauthorized
 */
router.post('/schedule', scheduleContent);

/**
 * @swagger
 * /scheduled:
 *   get:
 *     summary: List the signed-in creator's scheduled content
 *     responses:
 *       200:
 *         description: Successful response
 *       401:
 *         description: Unauthorized
 */
router.get('/scheduled', listScheduledContent);

/**
 * @swagger
 * /scheduled/{id}:
 *   delete:
 *     summary: Cancel a piece of scheduled content
 *     responses:
 *       200:
 *         description: Successful response
 *       400:
 *         description: Bad request
 *       401:
 *         description: Unauthorized
 *       404:
 *         description: Not found
 */
router.delete('/scheduled/:id', cancelScheduledContent);

/**
 * @swagger
 * /schedule/bulk:
 *   post:
 *     summary: Bulk schedule content via CSV upload
 *     description: Accepts a CSV file with columns: caption, media_url, scheduled_time, account_id, platform. Validates all rows before importing.
 *     responses:
 *       201:
 *         description: Import completed with success/error counts
 *       400:
 *         description: Invalid CSV format or missing required columns
 *       401:
 *         description: Unauthorized
 */
router.post('/schedule/bulk', csvUpload.single('file'), bulkScheduleContent);

module.exports = router;
