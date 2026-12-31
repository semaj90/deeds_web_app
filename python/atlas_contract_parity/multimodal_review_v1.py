from __future__ import annotations

from typing import Annotated, Literal, Union

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator

NonEmpty = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=1024)]
Revision = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=256)]
Sha256 = Annotated[str, StringConstraints(pattern=r"^sha256:[a-f0-9]{64}$")]
Uuid = Annotated[str, StringConstraints(pattern=r"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$")]
UtcTimestamp = Annotated[str, StringConstraints(pattern=r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?Z$")]


class ClosedModel(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class Subject(ClosedModel):
    kind: Literal["task", "case"]
    subjectId: NonEmpty


class Source(ClosedModel):
    sourceRef: NonEmpty
    sourceRevision: Revision
    sourceSha256: Sha256


class Producer(ClosedModel):
    kind: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=128)]
    revision: Revision


class Reviewer(ClosedModel):
    reviewerId: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=256)]
    reviewedAt: UtcTimestamp


class CitationSpan(ClosedModel):
    sourceRef: NonEmpty
    sourceRevision: Revision
    sourceSha256: Sha256
    startByte: Annotated[int, Field(ge=0)]
    endByte: Annotated[int, Field(gt=0)]
    spanSha256: Sha256

    @model_validator(mode="after")
    def nonempty(self) -> "CitationSpan":
        if self.endByte <= self.startByte:
            raise ValueError("BYTE_SPAN_MUST_BE_NONEMPTY")
        return self


class Box(ClosedModel):
    x: Annotated[float, Field(ge=0, allow_inf_nan=False)]
    y: Annotated[float, Field(ge=0, allow_inf_nan=False)]
    width: Annotated[float, Field(gt=0, allow_inf_nan=False)]
    height: Annotated[float, Field(gt=0, allow_inf_nan=False)]


class ReviewBase(ClosedModel):
    schema_: Literal["atlas.multimodal-review-observation.v1"] = Field(alias="schema")
    reviewId: Uuid
    lane: str
    subject: Subject
    source: Source
    producer: Producer
    producerScore: Annotated[float, Field(ge=0, le=1, allow_inf_nan=False)] | None
    reviewer: Reviewer
    authority: Literal["OBSERVATION_ONLY"]
    trainingEligible: Literal[False]
    taskCompletionChanged: Literal[False]


class RecommendationPayload(ClosedModel):
    recommendationId: NonEmpty
    decision: Literal["useful", "not_useful", "unsupported", "should_abstain"]
    citedSpans: Annotated[list[CitationSpan], Field(max_length=64)]


class RecommendationReview(ReviewBase):
    lane: Literal["recommendation"]
    payload: RecommendationPayload

    @model_validator(mode="after")
    def citation_matches_reviewed_source(self) -> "RecommendationReview":
        for citation in self.payload.citedSpans:
            if citation.sourceRef == self.source.sourceRef and (
                citation.sourceRevision != self.source.sourceRevision
                or citation.sourceSha256 != self.source.sourceSha256
            ):
                raise ValueError("CITATION_SOURCE_BINDING_STALE")
        return self


class ImagePayload(ClosedModel):
    mediaRef: NonEmpty
    mediaRevision: Revision
    mediaSha256: Sha256
    width: Annotated[int, Field(gt=0)]
    height: Annotated[int, Field(gt=0)]
    annotationId: NonEmpty
    annotationKind: Literal["class", "box", "mask"]
    decision: Literal["confirm", "correct", "reject"]
    correctedLabel: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=256)] | None
    box: Box | None
    maskSha256: Sha256 | None

    @model_validator(mode="after")
    def annotation_bounds(self) -> "ImagePayload":
        if self.box and (self.box.x + self.box.width > self.width or self.box.y + self.box.height > self.height):
            raise ValueError("BOX_OUTSIDE_IMAGE_BOUNDS")
        if self.annotationKind == "class" and not self.correctedLabel:
            raise ValueError("CLASS_LABEL_REQUIRED")
        if self.annotationKind == "box" and self.box is None:
            raise ValueError("BOX_ANNOTATION_REQUIRED")
        if self.annotationKind == "mask" and self.maskSha256 is None:
            raise ValueError("MASK_DIGEST_REQUIRED")
        return self


class ImageReview(ReviewBase):
    lane: Literal["image_observation"]
    payload: ImagePayload

    @model_validator(mode="after")
    def media_matches_reviewed_source(self) -> "ImageReview":
        if (self.source.sourceRef, self.source.sourceRevision, self.source.sourceSha256) != (
            self.payload.mediaRef, self.payload.mediaRevision, self.payload.mediaSha256
        ):
            raise ValueError("MEDIA_BINDING_MUST_MATCH_REVIEWED_SOURCE")
        return self


class TemporalPayload(ClosedModel):
    mediaRef: NonEmpty
    mediaRevision: Revision
    mediaSha256: Sha256
    eventId: NonEmpty
    decision: Literal["confirm", "correct", "reject"]
    eventLabel: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=256)]
    startFrame: Annotated[int, Field(ge=0)]
    endFrame: Annotated[int, Field(ge=0)]
    startMs: Annotated[int, Field(ge=0)]
    endMs: Annotated[int, Field(ge=0)]

    @model_validator(mode="after")
    def nonempty_interval(self) -> "TemporalPayload":
        if self.endFrame < self.startFrame:
            raise ValueError("FRAME_RANGE_REVERSED")
        if self.endMs <= self.startMs:
            raise ValueError("TIME_RANGE_MUST_BE_NONEMPTY")
        return self


class TemporalReview(ReviewBase):
    lane: Literal["temporal_observation"]
    payload: TemporalPayload

    @model_validator(mode="after")
    def media_matches_reviewed_source(self) -> "TemporalReview":
        if (self.source.sourceRef, self.source.sourceRevision, self.source.sourceSha256) != (
            self.payload.mediaRef, self.payload.mediaRevision, self.payload.mediaSha256
        ):
            raise ValueError("MEDIA_BINDING_MUST_MATCH_REVIEWED_SOURCE")
        return self


MultimodalReviewEnvelopeV1 = Annotated[
    Union[RecommendationReview, ImageReview, TemporalReview], Field(discriminator="lane")
]
