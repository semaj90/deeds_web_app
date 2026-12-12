function ConvertTo-ValidatedLlamaSlotsV1 {
  [CmdletBinding()]
  param([AllowNull()][object] $Response)

  if ($null -eq $Response) {
    return [pscustomobject]@{ reachable = $true; valid = $false; total = 0; busy = 0; reason = 'SLOTS_RESPONSE_NULL' }
  }

  $items = @($Response)
  if ($items.Count -eq 0) {
    return [pscustomobject]@{ reachable = $true; valid = $false; total = 0; busy = 0; reason = 'SLOTS_RESPONSE_EMPTY' }
  }

  $busy = 0
  foreach ($slot in $items) {
    if ($null -eq $slot -or $slot -is [string]) {
      return [pscustomobject]@{ reachable = $true; valid = $false; total = 0; busy = 0; reason = 'SLOTS_RESPONSE_MALFORMED' }
    }
    $property = $slot.PSObject.Properties['is_processing']
    if ($null -eq $property -or $property.Value -isnot [bool]) {
      return [pscustomobject]@{ reachable = $true; valid = $false; total = 0; busy = 0; reason = 'SLOTS_PROCESSING_STATE_UNPROVEN' }
    }
    if ($property.Value) { $busy++ }
  }

  return [pscustomobject]@{ reachable = $true; valid = $true; total = $items.Count; busy = $busy; reason = $null }
}

function Assert-LlamaVramReleasePreconditionsV1 {
  [CmdletBinding()]
  param(
    [Parameter(Mandatory)][object] $Slots,
    [Parameter(Mandatory)][bool] $ListenerIdentityVerified,
    [Parameter(Mandatory)][bool] $InferenceDrainGateVerified
  )

  if (-not $Slots.reachable -or $Slots.total -le 0) {
    throw "REFUSED_SLOTS_UNVERIFIED: $($Slots.reason)"
  }
  if ($Slots.busy -ne 0) {
    throw "REFUSED_SLOTS_BUSY: $($Slots.busy) active slot(s)."
  }
  if (-not $ListenerIdentityVerified) {
    throw 'REFUSED_LISTENER_IDENTITY_UNVERIFIED'
  }
  if (-not $InferenceDrainGateVerified) {
    throw 'REFUSED_INFERENCE_DRAIN_GATE_UNAVAILABLE'
  }
}

function Test-LlamaPortProcessIdentityV1 {
  [CmdletBinding()]
  param(
    [Parameter(Mandatory)][int] $Port,
    [AllowNull()][object] $Process
  )

  if ($null -eq $Process -or [int]$Process.ProcessId -le 0) { return $false }
  if ([string]$Process.Name -notmatch '^llama-server(?:\.exe)?$') { return $false }
  $commandLine = [string]$Process.CommandLine
  if ([string]::IsNullOrWhiteSpace($commandLine)) { return $false }
  return $commandLine -match "(?:--port\s+$Port(?:\s|$)|--port=$Port(?:\s|$))"
}

function Get-LlamaGpuAdmissionStateV1 {
  [CmdletBinding()]
  param(
    [Parameter(Mandatory)][int] $Port,
    [Parameter(Mandatory)][object] $ProcessIdentity,
    [Parameter(Mandatory)][object] $Slots,
    [Parameter(Mandatory)][object] $VramSnapshot,
    [int] $MinFreeVramMiB = 2000,
    [AllowNull()][object] $ExistingLease = $null
  )

  $freeMiB = $VramSnapshot.freeMiB
  $leaseActive = $false
  if ($null -ne $ExistingLease -and $ExistingLease.status -eq 'GPU_LEASE_GRANTED') {
    # Legacy, malformed, or future-dated leases remain blocking until an operator
    # reconciles them; only a well-formed, explicitly expired v2 lease is inactive.
    $expiresAt = $null
    $expiryValid = $false
    if ($ExistingLease.schema -eq 'atlas.gpu-vram-lease.v1' -and $ExistingLease.expiresAt) {
      try { $expiresAt = [DateTimeOffset]::Parse([string]$ExistingLease.expiresAt); $expiryValid = $true } catch { }
    }
    $leaseActive = (-not $expiryValid -or $expiresAt -gt [DateTimeOffset]::UtcNow)
  }

  if ($null -eq $ProcessIdentity.pid -and -not $Slots.reachable) {
    if ($null -eq $freeMiB) {
      return [pscustomobject]@{ state = 'UNKNOWN'; admissible = $false; reason = 'PHYSICAL_VRAM_UNPROVEN'; freeMiB = $null; minFreeMiB = $MinFreeVramMiB }
    }
    if ($leaseActive) {
      return [pscustomobject]@{ state = 'VERIFIED_STOPPED'; admissible = $false; reason = "EXISTING_LEASE_ACTIVE:$($ExistingLease.owner)"; freeMiB = $freeMiB; minFreeMiB = $MinFreeVramMiB }
    }
    if ([int]$freeMiB -lt $MinFreeVramMiB) {
      return [pscustomobject]@{ state = 'VERIFIED_STOPPED'; admissible = $false; reason = "VRAM_BELOW_THRESHOLD:${freeMiB}<${MinFreeVramMiB}"; freeMiB = $freeMiB; minFreeMiB = $MinFreeVramMiB }
    }
    return [pscustomobject]@{ state = 'VERIFIED_STOPPED'; admissible = $true; reason = $null; freeMiB = $freeMiB; minFreeMiB = $MinFreeVramMiB }
  }

  if ($null -ne $ProcessIdentity.pid -and -not $ProcessIdentity.isLlamaServer) {
    return [pscustomobject]@{ state = 'UNKNOWN'; admissible = $false; reason = 'NON_LLAMA_LISTENER_ON_PORT'; freeMiB = $freeMiB; minFreeMiB = $MinFreeVramMiB }
  }

  if ($Slots.reachable -and $Slots.valid -and $Slots.busy -eq 0) {
    if ($leaseActive) {
      return [pscustomobject]@{ state = 'RUNNING_IDLE'; admissible = $false; reason = "EXISTING_LEASE_ACTIVE:$($ExistingLease.owner)"; freeMiB = $freeMiB; minFreeMiB = $MinFreeVramMiB }
    }
    if ($null -eq $freeMiB -or [int]$freeMiB -lt $MinFreeVramMiB) {
      return [pscustomobject]@{ state = 'RUNNING_IDLE'; admissible = $false; reason = "VRAM_BELOW_THRESHOLD:${freeMiB}<${MinFreeVramMiB}"; freeMiB = $freeMiB; minFreeMiB = $MinFreeVramMiB }
    }
    return [pscustomobject]@{ state = 'RUNNING_IDLE'; admissible = $true; reason = $null; freeMiB = $freeMiB; minFreeMiB = $MinFreeVramMiB }
  }

  if ($Slots.reachable -and $Slots.busy -gt 0) {
    return [pscustomobject]@{ state = 'RUNNING_BUSY'; admissible = $false; reason = 'LLAMA_SLOTS_BUSY'; freeMiB = $freeMiB; minFreeMiB = $MinFreeVramMiB }
  }

  return [pscustomobject]@{ state = 'RUNNING_UNHEALTHY'; admissible = $false; reason = 'LLAMA_PROCESS_SLOTS_UNHEALTHY'; freeMiB = $freeMiB; minFreeMiB = $MinFreeVramMiB }
}

function Assert-Eg2GpuLeaseAdmissionStateV1 {
  [CmdletBinding()]
  param(
    [Parameter(Mandatory)][string] $Owner,
    [Parameter(Mandatory)][string] $AdmissionState
  )

  if ($Owner.Trim() -eq 'eg2-trt-rtx-18094' -and $AdmissionState.Trim() -ne 'VERIFIED_STOPPED') {
    throw "REFUSED_GPU_EG2_REQUIRES_STOPPED: expected VERIFIED_STOPPED, received $($AdmissionState.Trim())"
  }
}
