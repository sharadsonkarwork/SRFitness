@echo off
rem Reset the owner's password. Double-click this file. Not yet tried on the gym PC.
title SR Fitness - reset owner password
cd /d "%~dp0.."
echo.
echo  This sets a new password for the owner account and unlocks it.
echo  Close the SR Fitness window first if it is open.
echo.
set /p SRF_USER=Owner username (press Enter for "owner"): 
if "%SRF_USER%"=="" set SRF_USER=owner
call npm run -s create-owner -- %SRF_USER% "Gym Owner"
echo.
echo  If it says "Reset ... as owner", start SR Fitness again and sign in
echo  with that username and the new password.
pause
