def retry_failed_job(attempts: int, maximum: int = 3) -> bool:
    return attempts < maximum
