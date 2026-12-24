"""SQLAlchemy ORM models.

Every model module must be imported here so that ``Base.metadata`` knows all tables;
Alembic's autogenerate compares that metadata with the database.
"""

from app.data.models.base import Base
from app.data.models.competition import (
    Competition,
    CompetitionAnswer,
    CompetitionPlayer,
    CompetitionQuestion,
)
from app.data.models.conversation import Conversation, Message, MessageSource
from app.data.models.document import Document, DocumentChunk, ProcessingJob, Subject
from app.data.models.engagement import (
    BlockedReportEmail,
    ParentContact,
    StudyReminder,
    UserActivityDay,
)
from app.data.models.notification import Notification
from app.data.models.oauth import OAuthClient, OAuthCode, OAuthGrant, OAuthToken
from app.data.models.social import (
    DirectMessage,
    DirectThread,
    Friendship,
    GroupMember,
    MessageReport,
    SharedItem,
    UserBlock,
)
from app.data.models.study import (
    Exam,
    Flashcard,
    FlashcardDeck,
    NationalExamAttempt,
    NationalExamPaper,
    Note,
    Quiz,
    QuizAnswer,
    QuizAttempt,
    QuizQuestion,
    StudyEvent,
)
from app.data.models.usage import LlmUsage
from app.data.models.user import (
    AdminRoleChange,
    LoginAttempt,
    PendingOAuthSignup,
    SecurityToken,
    User,
    UserSession,
)

__all__ = [
    "AdminRoleChange",
    "Base",
    "BlockedReportEmail",
    "Competition",
    "CompetitionAnswer",
    "CompetitionPlayer",
    "CompetitionQuestion",
    "Conversation",
    "DirectMessage",
    "DirectThread",
    "GroupMember",
    "Document",
    "DocumentChunk",
    "Flashcard",
    "FlashcardDeck",
    "NationalExamAttempt",
    "NationalExamPaper",
    "Friendship",
    "LlmUsage",
    "LoginAttempt",
    "Message",
    "MessageReport",
    "MessageSource",
    "Exam",
    "Note",
    "Notification",
    "OAuthClient",
    "OAuthCode",
    "OAuthGrant",
    "OAuthToken",
    "ProcessingJob",
    "Quiz",
    "QuizAnswer",
    "QuizAttempt",
    "QuizQuestion",
    "ParentContact",
    "PendingOAuthSignup",
    "SecurityToken",
    "SharedItem",
    "StudyEvent",
    "StudyReminder",
    "Subject",
    "User",
    "UserActivityDay",
    "UserBlock",
    "UserSession",
]
