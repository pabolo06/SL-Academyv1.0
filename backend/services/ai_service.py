"""
SL Academy Platform - AI Service
Groq-powered AI features: lesson recommendations, doubt summaries, assistant chat.

Graceful degradation: returns safe fallbacks when GROQ_API_KEY is not set.
"""

import json
import logging
from typing import Dict, List, Optional

from core.config import settings

logger = logging.getLogger(__name__)

_FALLBACK_RECOMMENDATION_REASON = (
    "This lesson covers related topics that may help reinforce your understanding."
)


class AIService:
    """
    Groq-powered AI service for recommendations, doubt summaries and assistant chat.
    Uses llama-3.3-70b-versatile via settings.ai_model.
    """

    def __init__(self) -> None:
        self._client = None

    @property
    def is_enabled(self) -> bool:
        return bool(settings.groq_api_key)

    def _get_client(self):
        if self._client is None:
            from groq import AsyncGroq

            self._client = AsyncGroq(api_key=settings.groq_api_key)
        return self._client

    def _fallback_recommendations(self, available_lessons: List[Dict]) -> List[Dict[str, str]]:
        return [
            {"lesson_id": lesson["id"], "reason": _FALLBACK_RECOMMENDATION_REASON}
            for lesson in available_lessons[:3]
        ]

    async def generate_recommendations(
        self,
        pre_test_score: float,
        post_test_score: float,
        lesson_title: str,
        available_lessons: List[Dict],
    ) -> List[Dict[str, str]]:
        if not self.is_enabled or not available_lessons:
            return self._fallback_recommendations(available_lessons)

        try:
            lessons_list = "\n".join(
                f"- id={l['id']} title={l.get('title', '')}" for l in available_lessons[:20]
            )
            prompt = (
                f"A doctor completed lesson '{lesson_title}'. "
                f"Pre-test: {pre_test_score:.0f}%, post-test: {post_test_score:.0f}%. "
                f"Available lessons:\n{lessons_list}\n\n"
                "Return a JSON array of exactly 3 objects with keys lesson_id and reason. "
                "Reason must be in Portuguese, max 20 words. Respond ONLY with the JSON array."
            )

            client = self._get_client()
            response = await client.chat.completions.create(
                model=settings.ai_model,
                temperature=0.3,
                max_tokens=400,
                messages=[{"role": "user", "content": prompt}],
            )

            raw = response.choices[0].message.content.strip()
            # Extract JSON array from the response
            start = raw.find("[")
            end = raw.rfind("]") + 1
            if start >= 0 and end > start:
                recommendations = json.loads(raw[start:end])
                if isinstance(recommendations, list):
                    return recommendations[:3]
        except Exception as exc:
            logger.warning(f"AIService.generate_recommendations failed: {exc}")

        return self._fallback_recommendations(available_lessons)

    async def generate_doubt_summary(self, doubt_text: str) -> Optional[str]:
        if not self.is_enabled:
            return None
        try:
            client = self._get_client()
            response = await client.chat.completions.create(
                model=settings.ai_model,
                temperature=0.2,
                max_tokens=120,
                messages=[
                    {
                        "role": "user",
                        "content": (
                            f"Resuma em uma frase (max 25 palavras) a seguinte duvida medica: {doubt_text}"
                        ),
                    }
                ],
            )
            return response.choices[0].message.content.strip()
        except Exception as exc:
            logger.warning(f"AIService.generate_doubt_summary failed: {exc}")
            return None

    async def generate_assistant_response(
        self,
        messages: List[Dict[str, str]],
        role: str,
        hospital_context: Optional[str] = None,
    ) -> str:
        if not self.is_enabled:
            return "Assistente de IA temporariamente indisponivel."
        try:
            system_content = (
                "Voce e um assistente medico profissional da plataforma SL Academy. "
                "Ajude medicos e gestores hospitalares com informacoes claras e precisas. "
                "Responda sempre em portugues de forma objetiva e profissional."
            )
            if hospital_context:
                system_content += f" Contexto hospitalar: {hospital_context}"
            if role == "manager":
                system_content += (
                    " Voce esta conversando com um gestor hospitalar. "
                    "Foque em metricas, gestao de equipe e eficiencia operacional."
                )

            safe_messages = [
                message
                for message in messages
                if message.get("role") in {"user", "assistant"}
            ]
            full_messages = [{"role": "system", "content": system_content}, *safe_messages]

            client = self._get_client()
            response = await client.chat.completions.create(
                model=settings.ai_model,
                temperature=0.4,
                max_tokens=600,
                messages=full_messages,
            )
            return response.choices[0].message.content
        except Exception as exc:
            logger.warning(f"AIService.generate_assistant_response failed: {exc}")
            return "Assistente de IA temporariamente indisponivel. Tente novamente em alguns instantes."


# Global AI service instance
ai_service = AIService()
