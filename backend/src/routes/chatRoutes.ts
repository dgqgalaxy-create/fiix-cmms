import { Router } from 'express';
import { authenticate } from '../middlewares/authMiddleware';
import {
  chatUpload,
  getChatUnreadSummary,
  listConversations,
  createDirectConversation,
  createGroupConversation,
  addGroupParticipants,
  listMessages,
  sendMessage,
  softDeleteMessage,
  markConversationRead,
  reactToMessage,
} from '../controllers/chatController';
import { guardUuidParams } from '../middlewares/uuidParams';

const router = Router();
guardUuidParams(router);

router.use(authenticate);

router.get('/summary', getChatUnreadSummary);
router.get('/conversations', listConversations);
router.post('/conversations/direct', createDirectConversation);
router.post('/conversations/group', createGroupConversation);
router.post('/conversations/:id/participants', addGroupParticipants);
router.get('/conversations/:id/messages', listMessages);
router.post(
  '/conversations/:id/messages',
  chatUpload.fields([{ name: 'attachment', maxCount: 1 }]),
  sendMessage
);
router.delete('/conversations/:id/messages/:messageId', softDeleteMessage);
router.post('/conversations/:id/messages/:messageId/reactions', reactToMessage);
router.post('/conversations/:id/read', markConversationRead);

export default router;
