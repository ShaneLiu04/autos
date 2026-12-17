param([long]$WindowHandle, [int]$OwnerId)
# One user-initiated TextPattern query on the previously focused native control.
# Never enumerate windows, read ValuePattern or request the full document.
$ErrorActionPreference = 'Stop'
try {
    Add-Type -AssemblyName UIAutomationClient
    $element = [System.Windows.Automation.AutomationElement]::FromHandle([IntPtr]$WindowHandle)
    # Win32 EDIT may appear as a generic pane before .NET's client providers load.
    if ($element.Current.ControlType.ProgrammaticName -eq 'ControlType.Pane') {
        Add-Type -AssemblyName UIAutomationClientsideProviders
        $providers = [Reflection.Assembly]::LoadWithPartialName('UIAutomationClientsideProviders')
        [System.Windows.Automation.ClientSettings]::RegisterClientSideProviderAssembly($providers.GetName())
        $element = [System.Windows.Automation.AutomationElement]::FromHandle([IntPtr]$WindowHandle)
    }
    function Assert-Eligible {
        $info = $element.Current
        if ($info.ProcessId -ne $OwnerId -or $info.NativeWindowHandle -ne $WindowHandle -or
            $info.IsOffscreen -or !$info.IsEnabled -or $info.IsPassword -or
            $info.ControlType.ProgrammaticName -notin 'ControlType.Edit','ControlType.Document') {
            throw 'Unavailable'
        }
        $password = $element.GetCurrentPropertyValue(
            [System.Windows.Automation.AutomationElement]::IsPasswordProperty, $true)
        if ($password -isnot [bool] -or $password) { throw 'Protected or unknown' }
    }
    Assert-Eligible
    $pattern = $element.GetCurrentPattern([System.Windows.Automation.TextPattern]::Pattern)
    $ranges = $pattern.GetSelection()
    if ($ranges.Count -ne 1) { throw 'Select one range' }
    $text = $ranges[0].GetText(131073)
    Assert-Eligible
    if ([string]::IsNullOrWhiteSpace($text) -or $text.Contains([char]0)) { throw 'No selection' }
    $bytes = [Text.Encoding]::UTF8.GetBytes($text)
    if ($bytes.Length -gt 131072) { throw 'Too large' }
    [Console]::Write([Convert]::ToBase64String($bytes))
} catch {
    exit 1
}
