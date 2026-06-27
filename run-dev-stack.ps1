Set-Location 'D:\Development\App\ai-intent-api-v2'
$env:CHROMA_URL='http://127.0.0.1:8000'
$chroma = Start-Job -ScriptBlock { Set-Location 'D:\Development\App\ai-intent-api-v2'; chroma run --path data_db --host 127.0.0.1 --port 8000 }
Start-Sleep -Seconds 6
$api = Start-Job -ScriptBlock { Set-Location 'D:\Development\App\ai-intent-api-v2'; $env:CHROMA_URL='http://127.0.0.1:8000'; npm.cmd run dev }
Wait-Job $chroma, $api
