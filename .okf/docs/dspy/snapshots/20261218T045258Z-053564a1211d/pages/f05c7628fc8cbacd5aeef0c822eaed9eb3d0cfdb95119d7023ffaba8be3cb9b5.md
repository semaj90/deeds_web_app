# dspy.experimental.Citations ¶
## dspy.experimental.Citations ¶
Bases:
`Type`
Citations extracted from an LM response with source references.
This type represents citations returned by language models that support citation extraction, particularly Anthropic’s Citations API. Citations include the quoted text and source information.
Examples:
```
import os
import dspy
from dspy.signatures import Signature
from dspy.experimental import Citations, Document
os.environ["ANTHROPIC_API_KEY"] = "YOUR_ANTHROPIC_API_KEY"

class AnswerWithSources(Signature):
    '''Answer questions using provided documents with citations.'''
    documents: list[Document] = dspy.InputField()
    question: str = dspy.InputField()
    answer: str = dspy.OutputField()
    citations: Citations = dspy.OutputField()

# Create documents to provide as sources
docs = [
    Document(
        data="The Earth orbits the Sun in an elliptical path.",
        title="Basic Astronomy Facts"
    ),
    Document(
        data="Water boils at 100°C at standard atmospheric pressure.",
        title="Physics Fundamentals",
        context="Author: Dr. Smith; year: 2023"
    )
]

# Use with a model that supports citations like Claude
lm = dspy.LM("anthropic/claude-opus-4-1-20250805")
predictor = dspy.Predict(AnswerWithSources)
result = predictor(documents=docs, question="What temperature does water boil?", lm=lm)

for citation in result.citations.citations:
    print(citation.format())
```
### Methods: ¶
#### adapt_to_native_lm_feature ( signature , field_name , lm , lm_kwargs ) -> type [ Signature ] classmethod ¶
Source code in
`dspy/adapters/types/citation.py`
```
170
171
172
173
174
175
176
177
178
``` | ```
@classmethod
def adapt_to_native_lm_feature(cls, signature, field_name, lm, lm_kwargs) -> type["Signature"]:
    # TODO(upstream-lm15): Add document citation opt-in, title and context to
    # lm15, then restore native citations instead of this text-output fallback.
    # Native citations need a provider-side opt-in on document parts, which
    # lm15's DocumentPart cannot express yet. The field therefore stays in
    # the prompt and is parsed from the answer; citation parts a provider
    # returns anyway are still read in `parse_lm_response`.
    return signature
```
#### description () -> str classmethod ¶
Description of the citations type for use in prompts.
Source code in
`dspy/adapters/types/citation.py`
```
117
118
119
120
121
122
123
``` | ```
@classmethod
def description(cls) -> str:
    """Description of the citations type for use in prompts."""
    return (
        "Citations with quoted text and source references. "
        "Include the exact text being cited and information about its source."
    )
```
#### extract_custom_type_from_annotation ( annotation ) classmethod ¶
Extract all custom types from the annotation.
This is used to extract all custom types from the annotation of a field, while the annotation can have arbitrary level of nesting. For example, we detect
`Tool`
is in
`list[dict[str, Tool]]`
.
Source code in
`dspy/adapters/types/base_type.py`
```
54
55
56
57
58
59
60
61
62
63
64
65
66
67
68
69
70
71
72
73
74
75
76
77
78
``` | ```
@classmethod
def extract_custom_type_from_annotation(cls, annotation):
    """Extract all custom types from the annotation.

    This is used to extract all custom types from the annotation of a field, while the annotation can
    have arbitrary level of nesting. For example, we detect `Tool` is in `list[dict[str, Tool]]`.
    """
    # Direct match. Nested type like `list[dict[str, Event]]` passes `isinstance(annotation, type)` in python 3.10
    # while fails in python 3.11. To accommodate users using python 3.10, we need to capture the error and ignore it.
    try:
        if isinstance(annotation, type) and issubclass(annotation, cls):
            return [annotation]
    except TypeError:
        pass

    origin = get_origin(annotation)
    if origin is None:
        return []

    result = []
    # Recurse into all type args
    for arg in get_args(annotation):
        result.extend(cls.extract_custom_type_from_annotation(arg))

    return result
```
#### format () -> str ¶
Citations as a JSON list, the shape
`parse_value`
reads back.
Source code in
`dspy/adapters/types/citation.py`
```
125
126
127
128
129
``` | ```
def format(self) -> str:
    """Citations as a JSON list, the shape `parse_value` reads back."""
    import json

    return json.dumps([citation.format() for citation in self.citations], ensure_ascii=False)
```
#### from_dict_list ( citations_dicts : list [ dict [ str , Any ]]) -> Citations classmethod ¶
Convert a list of dictionaries to a Citations instance.
Parameters:
Name | Type | Description | Default
citations_dicts | list [ dict [ str , Any ]] | A list of dictionaries, where each dictionary should have ‘cited_text’ key and ‘document_index’, ‘start_char_index’, ‘end_char_index’ keys. | required
Returns:
Type | Description
Citations | A Citations instance.
Examples:
```
citations_dict = [
    {
        "cited_text": "The sky is blue",
        "document_index": 0,
        "document_title": "Weather Guide",
        "start_char_index": 0,
        "end_char_index": 15,
        "supported_text": "The sky was blue yesterday."
    }
]
citations = Citations.from_dict_list(citations_dict)
```
Source code in
`dspy/adapters/types/citation.py`
```
 88
 89
 90
 91
 92
 93
 94
 95
 96
 97
 98
 99
100
101
102
103
104
105
106
107
108
109
110
111
112
113
114
115
``` | ```
@classmethod
def from_dict_list(cls, citations_dicts: list[dict[str, Any]]) -> "Citations":
    """Convert a list of dictionaries to a Citations instance.

    Args:
        citations_dicts: A list of dictionaries, where each dictionary should have 'cited_text' key
            and 'document_index', 'start_char_index', 'end_char_index' keys.

    Returns:
        A Citations instance.

    Examples:
        ```python
        citations_dict = [
            {
                "cited_text": "The sky is blue",
                "document_index": 0,
                "document_title": "Weather Guide",
                "start_char_index": 0,
                "end_char_index": 15,
                "supported_text": "The sky was blue yesterday."
            }
        ]
        citations = Citations.from_dict_list(citations_dict)
        ```
    """
    citations = [cls.Citation(**item) for item in citations_dicts]
    return cls(citations=citations)
```
#### is_streamable () -> bool classmethod ¶
Whether the Citations type is streamable.
Source code in
`dspy/adapters/types/citation.py`
```
180
181
182
183
``` | ```
@classmethod
def is_streamable(cls) -> bool:
    """Whether the Citations type is streamable."""
    return True
```
#### parse_lm_response ( response : Response ) -> Optional [ Citations ] classmethod ¶
Read the citation parts of an lm15
`Response`
into Citations.
Source code in
`dspy/adapters/types/citation.py`
```
211
212
213
214
215
216
217
``` | ```
@classmethod
def parse_lm_response(cls, response: Response) -> Optional["Citations"]:
    """Read the citation parts of an lm15 `Response` into Citations."""
    parts = response.citations
    if not parts:
        return None
    return cls(citations=[cls.Citation.from_part(part) for part in parts])
```
#### parse_stream_chunk ( chunk ) -> Optional [ Citations ] classmethod ¶
Parse a stream chunk into Citations.
Parameters:
Name | Type | Description | Default
chunk | | A stream chunk from the LM. | required
Returns:
Type | Description
Optional [ Citations ] | A Citations object if the chunk contains citation data, None otherwise.
Source code in
`dspy/adapters/types/citation.py`
```
185
186
187
188
189
190
191
192
193
194
195
196
197
198
199
200
201
202
203
204
205
206
207
208
209
``` | ```
@classmethod
def parse_stream_chunk(cls, chunk) -> Optional["Citations"]:
    """
    Parse a stream chunk into Citations.

    Args:
        chunk: A stream chunk from the LM.

    Returns:
        A Citations object if the chunk contains citation data, None otherwise.
    """
    try:
        # Listener chunks carry a streamed lm15 citation part under provider_specific_fields.
        if hasattr(chunk, "choices") and chunk.choices:
            delta = chunk.choices[0].delta
            if hasattr(delta, "provider_specific_fields") and delta.provider_specific_fields:
                citation_data = delta.provider_specific_fields.get("citation")
                if citation_data:
                    part = CitationPart(
                        text=citation_data.get("text"), title=citation_data.get("title"), url=citation_data.get("url"),
                    )
                    return cls(citations=[cls.Citation.from_part(part)])
    except Exception:
        pass
    return None
```
#### serialize_model () ¶
Source code in
`dspy/adapters/types/base_type.py`
```
86
87
88
89
90
91
92
93
94
95
96
``` | ```
def serialize_model(self):
    formatted = self.format()
    if isinstance(formatted, list):
        if not all(_is_part(part) for part in formatted):
            raise TypeFormatError(
                f"{type(self).__name__}.format() must return a string or dspy.lm15 content parts; "
                "OpenAI-style content dictionaries are no longer accepted (DSPy 3.5)."
            )
        payload = json.dumps([part_to_dict(part) for part in formatted], ensure_ascii=False)
        return f"{CUSTOM_TYPE_START_IDENTIFIER}{payload}{CUSTOM_TYPE_END_IDENTIFIER}"
    return formatted
```
#### validate_input ( data : Any ) classmethod ¶
Source code in
`dspy/adapters/types/citation.py`
```
131
132
133
134
135
136
137
138
139
140
141
142
143
144
145
146
147
148
149
150
151
152
153
154
155
156
``` | ```
@pydantic.model_validator(mode="before")
@classmethod
def validate_input(cls, data: Any):
    if isinstance(data, cls):
        return data

    # Handle case where data is a list of dicts with citation info
    if isinstance(data, list) and all(isinstance(item, dict) and "cited_text" in item for item in data):
        return {"citations": [cls.Citation(**item) for item in data]}

    # Handle case where data is a dict
    elif isinstance(data, dict):
        if "citations" in data:
            # Handle case where data is a dict with "citations" key
            citations_data = data["citations"]
            if isinstance(citations_data, list):
                return {
                    "citations": [
                        cls.Citation(**item) if isinstance(item, dict) else item for item in citations_data
                    ]
                }
        elif "cited_text" in data:
            # Handle case where data is a single citation dict
            return {"citations": [cls.Citation(**data)]}

    raise ValueError(f"Received invalid value for `Citations`: {data}")
```
March 11, 2026