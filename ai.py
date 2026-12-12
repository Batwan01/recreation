"""AI 추첨: Claude가 편지 중에서 기준에 맞는 N통을 고른다.

`anthropic` 패키지가 있을 때만 동작한다 (pip install anthropic).
인증: `ant auth login` 또는 환경변수 ANTHROPIC_API_KEY.
작성자 이름은 보내지 않고, 편지 번호·받는 사람·본문만 보낸다.
"""
import json

MODEL = "claude-opus-5-5"


class AiError(Exception):
    pass


def available():
    try:
        import anthropic  # noqa: F401
        return True, ""
    except ImportError:
        return False, "AI 추첨을 쓰려면 서버에 anthropic 패키지가 필요해요 (pip install anthropic)."


def pick_letters(letters, n, criteria):
    """letters: [{"id", "to", "body"}] → [{"letter_id", "reason"}] (최대 n개)."""
    ok, msg = available()
    if not ok:
        raise AiError(msg)
    import anthropic

    listing = "\n\n".join(f"<letter id=\"{l['id']}\" to=\"{l['to']}\">\n{l['body']}\n</letter>" for l in letters)
    schema = {
        "type": "object",
        "properties": {
            "winners": {
                "type": "array",
                "items": {
                    "type": "object",
                    "properties": {
                        "letter_id": {"type": "integer"},
                        "reason": {"type": "string"},
                    },
                    "required": ["letter_id", "reason"],
                    "additionalProperties": False,
                },
            }
        },
        "required": ["winners"],
        "additionalProperties": False,
    }
    system = (
        "당신은 동아리 송년회의 편지 이벤트 심사위원입니다. 참석자들이 쓴 편지 중에서 "
        "주어진 기준에 가장 잘 맞는 편지를 고릅니다. 고른 이유는 무대에서 읽어 줄 수 있게 "
        "따뜻하고 재치 있는 한국어 한 문장(60자 이내)으로 씁니다. 이유에 작성자를 추측하는 말은 넣지 않습니다."
    )
    user = (
        f"심사 기준: {criteria}\n\n"
        f"아래 편지 {len(letters)}통 중에서 정확히 {n}통을 골라 주세요. 같은 편지를 두 번 고르지 마세요.\n\n{listing}"
    )
    try:
        client = anthropic.Anthropic()
        resp = client.beta.messages.create(
            model=MODEL,
            max_tokens=16000,
            betas=["server-side-fallback-2026-07-01"],
            fallbacks="default",
            output_config={"effort": "medium", "format": {"type": "json_schema", "schema": schema}},
            system=system,
            messages=[{"role": "user", "content": user}],
        )
    except anthropic.AuthenticationError:
        raise AiError("Claude API 인증이 없어요. 서버에 ANTHROPIC_API_KEY를 설정하거나 `ant auth login`을 해 주세요.")
    except anthropic.PermissionDeniedError:
        raise AiError("이 API 키로는 Claude를 쓸 수 없어요.")
    except anthropic.RateLimitError:
        raise AiError("요청이 너무 많아요. 잠시 후 다시 해 주세요.")
    except anthropic.APIConnectionError:
        raise AiError("Claude API에 연결하지 못했어요. 서버 인터넷 연결을 확인해 주세요.")
    except anthropic.APIStatusError as e:
        raise AiError(f"Claude API 오류 ({e.status_code}).")

    if resp.stop_reason == "refusal":
        raise AiError("AI가 이 요청을 처리하지 않았어요. 랜덤이나 직접 선발을 써 주세요.")
    text = next((b.text for b in resp.content if b.type == "text"), "")
    try:
        data = json.loads(text)
    except ValueError:
        raise AiError("AI 응답을 읽지 못했어요. 다시 시도해 주세요.")
    return data.get("winners", [])
