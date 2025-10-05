import io
import os
import json
from datetime import datetime, timedelta
from PIL import Image, ImageDraw, ImageFont
from django.http import FileResponse, JsonResponse, HttpResponse
from rest_framework.decorators import api_view
from rest_framework.response import Response
from rest_framework import status
from django.conf import settings
import requests
from pypdf import PdfWriter, PdfReader
from PyPDF2 import PdfReader, PdfWriter, PdfMerger

from django.views.decorators.csrf import csrf_exempt


ORS_API_KEY = "eyJvcmciOiI1YjNjZTM1OTc4NTExMTAwMDFjZjYyNDgiLCJpZCI6ImE3MmYxYTVkN2RmYTQ4OTA4NmJlYjVmZmU3MDI3MmI1IiwiaCI6Im11cm11cjY0In0="

# HOS Configuration
HOS_CONFIG = {
    "max_driving_hours": 11,
    "max_duty_hours": 14,
    "min_break_time": 0.5,  
    "min_rest_time": 10,   
    "cycle_hours": 70,
    "cycle_days": 8
}

STATUS_Y_MAP = {
    "Off Duty": 196,
    "Sleeper": 212,
    "Driving": 225,
    "On Duty": 243,
}

def time_to_x(time_str, x_start=65, x_end=454):
    h, m = map(int, time_str.split(":"))
    total_hours = h + (m/60)
    usable_width = x_end - x_start
    return int(x_start + (total_hours / 24) * usable_width)


def geocode(location):
    """Geocode address to coordinates using ORS"""
    url = "https://api.openrouteservice.org/geocode/search"
    params = {"api_key": ORS_API_KEY, "text": location}
    try:
        r = requests.get(url, params=params, timeout=30)
        r.raise_for_status()
        features = r.json().get("features", [])
        if not features:
            raise ValueError(f"Could not geocode {location}")
        return features[0]["geometry"]["coordinates"]  # [lon, lat]
    except requests.exceptions.RequestException as e:
        raise ValueError(f"Geocoding API error for {location}: {str(e)}")



def calculate_hos_timeline(total_duration_hr, distance_km, start_time="07:00"):
    """
    - Anchors times to a real date so midnight crossing is detected.
    - Splits segments at midnight so each segment belongs to a single calendar day.
    - Enforces:
        * 11 hr driving per duty day (max_driving_hours)
        * 14 hr duty per day (max_duty_hours)
        * 30 min break after 8 continuous hours driving
        * 10 hr minimum rest (min_rest_time) when day driving/duty caps hit
    Returns: list of segments with fields: day (1-based), start (HH:MM), end (HH:MM), status, description
    """
    timeline = []

    # anchor "day 1" to today at midnight
    anchor_date = datetime.now().replace(hour=0, minute=0, second=0, microsecond=0)
    current_time = anchor_date + timedelta(
        hours=int(start_time.split(":")[0]), minutes=int(start_time.split(":")[1])
    )
    day_count = 1

    # If start not midnight, mark off-duty 00:00 -> start_time on day 1
    if start_time != "00:00":
        timeline.append({
            "day": day_count,
            "start": "00:00",
            "end": start_time,
            "status": "Off Duty",
            "description": "Off Duty before starting shift"
        })

    remaining_seconds = int(total_duration_hr * 3600)
    driving_time_today = 0        # seconds driven in current calendar day
    duty_time_today = 0          # seconds on-duty in current calendar day (driving + on-duty)
    continuous_driving = 0       # seconds since last break (resets on any non-driving)
    
    km_per_hour = distance_km / total_duration_hr if total_duration_hr > 0 else 0
    cumulative_km = 0
    fuel_stops = []
    # helper to format time
    def hhmm(dt):
        return dt.strftime("%H:%M")

    # helper to add a segment, handling split at midnight
    def add_segment_for_span(start_dt, end_dt, status, description):
        nonlocal day_count, current_time, driving_time_today, duty_time_today, continuous_driving

        seg_start = start_dt
        while seg_start < end_dt:
            # midnight of seg_start's calendar day
            day_midnight = (seg_start.replace(hour=0, minute=0, second=0, microsecond=0) + timedelta(days=1))
            seg_part_end = min(end_dt, day_midnight)

            seg_day = (seg_start - anchor_date).days + 1
            timeline.append({
                "day": seg_day,
                "start": hhmm(seg_start),
                "end": hhmm(seg_part_end if seg_part_end.time() != datetime.max.time() else (seg_part_end - timedelta(seconds=1))),
                "status": status,
                "description": description
            })

            # update counters for this partial span
            dur = int((seg_part_end - seg_start).total_seconds())
            if status == "Driving":
                driving_time_today += dur
                continuous_driving += dur
            else:
                # non-driving resets continuous driving (per 30-min break rule)
                if status in ("Off Duty", "Sleeper", "On Duty"):
                    continuous_driving = 0

            if status in ("Driving", "On Duty"):
                duty_time_today += dur

            # if seg_part_end reached midnight, move to new day and reset day counters
            if seg_part_end >= day_midnight:
                # advance day counters: next day starts at 00:00
                day_count += 1
                # reset daily counters for the new calendar day
                driving_time_today = 0
                duty_time_today = 0
                continuous_driving = 0  # assuming restful midnight boundary resets continuous driving
            seg_start = seg_part_end

    # main loop: produces driving chunks, insert breaks and rest resets as required
    while remaining_seconds > 0:
        # If we've already used up daily driving or duty, force 10-hr reset
        if driving_time_today >= HOS_CONFIG["max_driving_hours"] * 3600 or duty_time_today >= HOS_CONFIG["max_duty_hours"] * 3600:
            # finish current day (if current_time not at midnight, make an Off Duty block until 23:59)
            end_of_day = (current_time.replace(hour=23, minute=59, second=0, microsecond=0) + timedelta(minutes=1))
            if current_time < end_of_day:
                add_segment_for_span(current_time, end_of_day, "Off Duty", "End of duty day")
            # start next day with 10 hour rest
            current_time = (current_time.replace(hour=0, minute=0, second=0, microsecond=0) + timedelta(days=1))
            rest_end = current_time + timedelta(hours=HOS_CONFIG["min_rest_time"])
            add_segment_for_span(current_time, rest_end, "Off Duty", "10-hour rest period")
            current_time = rest_end
            # reset counters for the new duty day
            day_count = (current_time - anchor_date).days + 1
            driving_time_today = 0
            duty_time_today = 0
            continuous_driving = 0
            continue

        # If continuous driving already >= 8h, force 30-min break
        if continuous_driving >= 8 * 3600:
            break_end = current_time + timedelta(minutes=30)
            add_segment_for_span(current_time, break_end, "Off Duty", "break -30 min")
            current_time = break_end
            # break resets continuous driving but counts toward duty
            duty_time_today += 30 * 60
            continuous_driving = 0
            continue

        # compute allowed seconds remaining in this calendar day for driving
        allowed_driving_today = int(HOS_CONFIG["max_driving_hours"] * 3600) - driving_time_today
        allowed_duty_today = int(HOS_CONFIG["max_duty_hours"] * 3600) - duty_time_today
        allowed_until_8h_break = int(8 * 3600) - continuous_driving  # seconds until mandatory break

        # determine next driving chunk length (seconds)
        max_driving_segment = min(remaining_seconds, allowed_driving_today, allowed_duty_today, allowed_until_8h_break)

        if max_driving_segment > 0:
            segment_end = current_time + timedelta(seconds=max_driving_segment)
            seg_hours = max_driving_segment / 3600
            seg_km = seg_hours * km_per_hour
            
            # Check if this driving segment would trigger a fuel stop
            if cumulative_km + seg_km >= 1609:
                # Calculate exactly when we hit 1609 km
                km_to_stop = 1609 - cumulative_km
                if km_to_stop > 0:  # Only if we haven't already passed 1609 km
                    hrs_to_stop = km_to_stop / km_per_hour
                    stop_time = current_time + timedelta(hours=hrs_to_stop)
                    
                    # Driving up to fuel stop
                    add_segment_for_span(current_time, stop_time, "Driving", 
                                    f"Driving to fuel stop ({km_to_stop:.1f} km)")
                    
                    # Insert fuel stop (30 minutes)
                    stop_end = stop_time + timedelta(minutes=30)
                    add_segment_for_span(stop_time, stop_end, "On Duty", "Fuel stop (30 min)")
                    
                    # Record fuel stop
                    fuel_stops.append({
                        "day": day_count,
                        "distance_km": cumulative_km + km_to_stop,
                        "description": f"Fuel stop at {cumulative_km + km_to_stop:.1f} km"
                    })
                    
                    # Update trackers
                    cumulative_km += km_to_stop  
                    current_time = stop_end
                    remaining_seconds -= int(hrs_to_stop * 3600 + 1800)  
                    
                    # Reset daily counters for the fuel stop period
                    driving_time_today = 0
                    duty_time_today = 30 * 60  # 30-minute fuel stop counts as duty
                    continuous_driving = 0
                    continue
            
            # If no fuel stop triggered in this segment, proceed with normal driving
            add_segment_for_span(current_time, segment_end, "Driving", f"Driving segment - {seg_hours:.1f}h")
            cumulative_km += seg_km
            current_time = segment_end
            remaining_seconds -= max_driving_segment            



    # After route is done, trip is complete
    last_day = (current_time - anchor_date).days + 1
    print(f"Trip completed on day {last_day} at {current_time.strftime('%H:%M')}")
     
        # Finally, compress consecutive segments with same status & same day 
    cleaned = []
    for seg in timeline:
        if not cleaned:
            cleaned.append(seg)
            continue
            
        prev = cleaned[-1]
        # Only merge if same day, same status, and contiguous
        if (prev["day"] == seg["day"] and 
            prev["status"] == seg["status"] and 
            prev["end"] == seg["start"]):
            # Merge segments
            prev["end"] = seg["end"]
            # Combine descriptions intelligently
            if "Driving" in prev["description"] and "Driving" in seg["description"]:
                prev["description"] = "Driving"
            elif prev["description"] != seg["description"]:
                prev["description"] = f"{prev['description']}; {seg['description']}"[:50]
        else:
            cleaned.append(seg)

    return cleaned, fuel_stops

@api_view(["POST"])
def plan_trip(request):
    """
    Main trip planning endpoint that integrates with ORS API
    Inputs: current_location, pickup, dropoff, cycle_hours
    Outputs: Route data, HOS timeline, and trip information
    """
    data = request.data
    current_location = data.get("current_location")
    pickup = data.get("pickup")
    dropoff = data.get("dropoff")
    cycle_hours = float(data.get("cycle_hours", 0))

    # Validate required fields
    if not all([current_location, pickup, dropoff]):
        return Response(
            {"error": "current_location, pickup, and dropoff are required"},
            status=status.HTTP_400_BAD_REQUEST
        )

    try:
        # --- Geocode ---
        try:
            curr_coords = geocode(current_location)
            pickup_coords = geocode(pickup)
            dropoff_coords = geocode(dropoff)
        except Exception as e:
            return Response({"error": str(e)}, status=status.HTTP_400_BAD_REQUEST)

        # --- Step 2: ORS Route ---
        route_url = "https://api.openrouteservice.org/v2/directions/driving-hgv"
        body = {
            "coordinates": [curr_coords, pickup_coords, dropoff_coords],
            "instructions": True,
            "geometry": True
        }
        headers = {"Authorization": ORS_API_KEY, "Content-Type": "application/json"}

        r = requests.post(route_url, json=body, headers=headers, timeout=30)
        route_data = r.json()

        routes = route_data.get("routes", [])
        if not routes:
            if "error" in route_data:
                return Response({"error": f"ORS API error: {route_data['error']}"}, status=status.HTTP_400_BAD_REQUEST)
            return Response({"error": "No routes found"}, status=status.HTTP_400_BAD_REQUEST)

        # ---  Extract route info ---
        route = routes[0]
        summary = route.get("summary", {})
        distance = summary.get("distance", 0)   # meters
        duration = summary.get("duration", 0)   # seconds

        # Extract the full geometry - this contains the actual  route
        geometry = route.get("geometry")
        print(f"ORS Geometry type: {type(geometry)}")
        print(f"ORS Geometry length: {len(geometry) if geometry else 'None'}")

        # If geometry is an encoded polyline string, we need to decode it
        if isinstance(geometry, str):
            print("Geometry is encoded polyline")
            try:
                import polyline
                # Decode the polyline to get [lat, lon] coordinates
                decoded_coords = polyline.decode(geometry)
                # Convert to [lon, lat] format for consistency
                geometry = [[lon, lat] for lat, lon in decoded_coords]
                print(f"Decoded polyline to {len(geometry)} points")
            except ImportError:
                geometry = [curr_coords, pickup_coords, dropoff_coords]
        elif isinstance(geometry, list) and geometry:
            print(f"Geometry is list with {len(geometry)} points")
            # ORS returns coordinates in [lon, lat] format, which is what we want
        else:
            print("No detailed geometry, using basic coordinates")
            geometry = [curr_coords, pickup_coords, dropoff_coords]

        # Extract steps for turn-by-turn directions
        steps = []
        for segment in route.get("segments", []):
            for step in segment.get("steps", []):
                steps.append({
                    "instruction": step.get("instruction", ""),
                    "distance": step.get("distance", 0),
                    "duration": step.get("duration", 0),
                    "type": step.get("type", "")
                })

        print(f"Final geometry points: {len(geometry)}")

        # ---  Build HOS timeline ---
        total_duration_hr = duration / 3600
        distance_km = distance / 1000
        timeline, fuel_stops = calculate_hos_timeline(total_duration_hr, distance_km, start_time="07:00")



        # ---  Insert Pickup ---
        if timeline:
            first_seg = timeline[0]
            pickup_start = first_seg["start"]
            pickup_end = (datetime.strptime(pickup_start, "%H:%M") + timedelta(hours=1)).strftime("%H:%M")

            pickup_block = {
                "day": first_seg["day"],
                "start": pickup_start,
                "end": pickup_end,
                "status": "On Duty",
                "description": f"Pickup at {pickup}"
            }

            # Replace first_seg.start with pickup_end so driving starts after pickup
            first_seg["start"] = pickup_end
            timeline.insert(0, pickup_block)

        # --- Insert Dropoff ---
        if timeline:
            # Find the last actual driving segment to place dropoff at a reasonable time
            last_driving_segment = None
            for seg in reversed(timeline):
                if seg["status"] in ["Driving", "On Duty"]:
                    last_driving_segment = seg
                    break
            
            if last_driving_segment:
                dropoff_start = last_driving_segment["end"]
            else:
                # Fallback: uses the last segment's end time
                dropoff_start = timeline[-1]["end"]
            
            dropoff_end = (datetime.strptime(dropoff_start, "%H:%M") + timedelta(hours=1)).strftime("%H:%M")

            dropoff_block = {
                "day": timeline[-1]["day"],  # Use the last day from timeline
                "start": dropoff_start,
                "end": dropoff_end,
                "status": "On Duty", 
                "description": f"Dropoff at {dropoff}"
            }
            timeline.append(dropoff_block)


        # ---  Compute daily mileage ---
        km_per_hour = distance_km / total_duration_hr if total_duration_hr > 0 else 0
        daily_mileage = {}

        for seg in timeline:
            if seg["status"] == "Driving":
                try:
                    # Calculate segment duration in hours
                    start_dt = datetime.strptime(seg["start"], "%H:%M")
                    end_dt = datetime.strptime(seg["end"], "%H:%M")
                    
                    # Handle overnight segments (end time < start time)
                    if end_dt < start_dt:
                        end_dt = end_dt.replace(day=end_dt.day + 1)
                    
                    seg_hours = (end_dt - start_dt).seconds / 3600
                    seg_km = seg_hours * km_per_hour
                    day = str(seg["day"])
                    daily_mileage[day] = daily_mileage.get(day, 0) + seg_km
                except Exception as e:
                    print(f"Error calculating mileage for segment: {seg}, error: {e}")
                    continue

        # Round values for neatness
        daily_mileage = {d: round(km, 2) for d, km in daily_mileage.items()}

        # Also add total trip distance to trip_info for the PDF
        total_trip_distance = distance_km               

        # --- Step 8: Build Response ---
        response_data = {
            "current_location": current_location,
            "pickup": pickup,
            "dropoff": dropoff,
            "cycle_hours_used": cycle_hours,
            "distance_km": round(distance_km, 2),
            "duration_hr": round(total_duration_hr, 2),
            "total_days": max([seg["day"] for seg in timeline]) if timeline else 1,
            "steps": steps,
            "timeline": timeline,
            "fuel_stops": fuel_stops,
            "geometry": geometry,
            "daily_mileage": daily_mileage,
            "coordinates": {
                    "start": curr_coords,  # [lon, lat]
                    "pickup": pickup_coords, 
                    "dropoff": dropoff_coords
                },
            "hos_summary": {
                "total_driving_hours": sum([
                    (datetime.strptime(seg["end"], "%H:%M") - datetime.strptime(seg["start"], "%H:%M")).seconds / 3600
                    for seg in timeline if seg["status"] == "Driving"
                ]),
                "days_required": max([seg["day"] for seg in timeline]) if timeline else 1,
                "cycle_hours_remaining": HOS_CONFIG["cycle_hours"] - float(cycle_hours)
            }
        }

        # save locally
        trip_file = os.path.join(settings.BASE_DIR, "planner", "trip.json")
        with open(trip_file, "w") as f:
            json.dump(response_data, f, indent=4)

        return Response(response_data, status=status.HTTP_200_OK)

    except requests.exceptions.RequestException as e:
        return Response({"error": f"Routing API error: {str(e)}"}, status=status.HTTP_502_BAD_GATEWAY)
    except Exception as e:
        return Response({"error": f"Trip planning error: {str(e)}"}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)


def merge_pdfs_with_spacing(pdfs):
    writer = PdfWriter()
    
    for i, pdf_bytes in enumerate(pdfs):
        reader = PdfReader(io.BytesIO(pdf_bytes))
        for page in reader.pages:
            writer.add_page(page)
        
        # Add a blank page after each day except the last
        if i < len(pdfs) - 1:
            width = reader.pages[0].mediabox.width
            height = reader.pages[0].mediabox.height
            writer.add_blank_page(width=width, height=height)

    final_buf = io.BytesIO()
    writer.write(final_buf)
    final_buf.seek(0)
    return final_buf

@api_view(["POST"])
def generate_log(request):
    """
    Generate driver logbook PDF from saved trip.json
    """
    # Load trip.json instead of relying on request payload
    trip_file = os.path.join(settings.BASE_DIR, "planner", "trip.json")
    if not os.path.exists(trip_file):
        return Response({"error": "No saved trip found. Run /plan-trip first."}, status=400)

    with open(trip_file, "r") as f:
        trip_data = json.load(f)

    timeline = trip_data.get("timeline", [])
    fuel_stops = trip_data.get("fuel_stops", [])

    trip_info = {
        "current_location": trip_data.get("current_location", ""),
        "dropoff": trip_data.get("dropoff", ""),
        "date": datetime.now().strftime("%m/%d/%Y"),
        
        # "miles_driving_today": trip_data.get("distance_km", 0),
        # "total_miles_today": trip_data.get("distance_km", 0),
        "carrier": trip_data.get("carrier", "Demo Carrier Inc."),
        "office_address": trip_data.get("office_address", "123 Main St"),
        "home_terminal_address": trip_data.get("home_terminal_address", "Truck Yard"),
        "shipping_docs": trip_data.get("shipping_docs", "BOL12345"),
        "truck_number": trip_data.get("truck_number", "TX100"),
        "manifest_no": trip_data.get("manifest_no", "MAN123")
    }
    daily_mileage = trip_data.get("daily_mileage", {})

    if not timeline:
        return Response({"error": "No timeline found in trip.json"}, status=400)


    # Group timeline by day
    days = {}
    for segment in timeline:
        days.setdefault(segment["day"], []).append(segment)

    pdfs = []
    for day_num, day_segments in sorted(days.items()):
        # Load template
        template_path = os.path.join(settings.BASE_DIR, "planner", "static", "daily_log_template.png")
        try:
            template = Image.open(template_path).convert("RGB")
        except FileNotFoundError:
            template = Image.new("RGB", (500, 400), "white")
            draw = ImageDraw.Draw(template)
            draw.text((50, 50), f"Day {day_num} log (template missing)", fill="black")
        draw = ImageDraw.Draw(template)

        try:
            font = ImageFont.truetype("arial.ttf", 12)
        except:
            font = ImageFont.load_default()

        # --- HEADER INFO ---
        # Current location (96,40) and dropoff (278,40)
        draw.text((96, 30), trip_info.get("current_location", ""), fill="black", font=font)
        draw.text((278, 30), trip_info.get("dropoff", ""), fill="black", font=font)

        # Date boxes (month/day/year at 179,12 / 222,12 / 264,12)
        today = datetime.now()
        draw.text((179, 4), today.strftime("%m"), fill="black", font=font)
        draw.text((222, 4), today.strftime("%d"), fill="black", font=font)
        draw.text((264, 4), today.strftime("%Y"), fill="black", font=font)

        # --- MILEAGE INFO ---
        miles_today = round(daily_mileage.get(str(day_num), 0), 2)
                
        # Calculate cumulative mileage for "Total Mileage Today"
        cumulative_mileage = 0
        for prev_day in range(1, day_num + 1):
            cumulative_mileage += daily_mileage.get(str(prev_day), 0)
        
        
        draw.text((61, 70), str(miles_today), fill="black", font=font)   # Total Miles Driving Today
        draw.text((149, 70), str(round(cumulative_mileage, 2)), fill="black", font=font)
        
        # Carrier / addresses placeholders
        draw.text((240, 62), "Carrier Inc.", fill="black", font=font)
        draw.text((240, 83), "123 Main Office Rd", fill="black", font=font)
        draw.text((240, 104), "456 Home Terminal St", fill="black", font=font)
        draw.text((33, 339), trip_info["shipping_docs"], fill="black", font=font)
        draw.text((33, 368), trip_info["manifest_no"], fill="black", font=font)
        draw.text((95, 103), trip_info["truck_number"], fill="black", font=font)

        # --- DUTY LINES ---
        for seg in day_segments:
            status_type = seg.get("status")
            start_time = seg.get("start")
            end_time = seg.get("end")
            description = seg.get("description", "")
            if not (status_type and start_time and end_time):
                continue

            y = STATUS_Y_MAP.get(status_type, 200)
            x1 = time_to_x(start_time)   
            x2 = time_to_x(end_time)

            if x2 > x1:
                color = "blue" if status_type == "Driving" else "green" if status_type == "On Duty" else "red"
                draw.line((x1, y, x2, y), fill=color, width=3)

                remarks_base_y = 290
                last_remark_x = -999
                remark_y_offset = 0

                for seg in day_segments:
                    desc = seg.get("description", "")
                    if not desc:
                        continue

                    # Only show key events
                    if any(key in desc.lower() for key in ["pickup", "dropoff", "break", "fuel stop"]):
                        x_pos = time_to_x(seg["start"])
                        y_status = STATUS_Y_MAP.get(seg["status"], 225)

                        # vertical drop line
                        draw.line((x_pos, y_status, x_pos, remarks_base_y), fill="black", width=1)

                        # stagger remarks if they’re too close
                        if abs(x_pos - last_remark_x) < 40:
                            remark_y_offset += 15
                        else:
                            remark_y_offset = 0

                        draw.text((x_pos - 20, remarks_base_y + remark_y_offset), desc[:25], fill="black", font=font)
                        last_remark_x = x_pos


                draw.ellipse((x1-2, y-2, x1+2, y+2), fill="black")
                draw.ellipse((x2-2, y-2, x2+2, y+2), fill="black")

                # if description:
                #     draw.text((x1 + 5, y + 5), description[:20], fill="darkgray", font=font)

        # --- TOTAL HOURS ---
        def calculate_segment_duration(start_time, end_time):
            """Calculate duration between two times, handling overnight case"""
            start_dt = datetime.strptime(start_time, "%H:%M")
            end_dt = datetime.strptime(end_time, "%H:%M")
            
            # If end time is earlier than start time, it crosses midnight
            if end_dt < start_dt:
                end_dt = end_dt.replace(day=end_dt.day + 1)
            
            duration = (end_dt - start_dt).total_seconds() / 3600
            return duration

        # Initialize totals
        off_duty_hours = 0
        sleeper_hours = 0  
        driving_hours = 0
        onduty_hours = 0

        # Calculate hours for each status type
        for seg in day_segments:
            duration = calculate_segment_duration(seg["start"], seg["end"])
            
            if seg["status"] == "Off Duty":
                off_duty_hours += duration
            elif seg["status"] == "Sleeper":
                sleeper_hours += duration
            elif seg["status"] == "Driving":
                driving_hours += duration
            elif seg["status"] == "On Duty":
                onduty_hours += duration

        # Round to 1 decimal place for display
        off_duty_hours = round(off_duty_hours, 1)
        sleeper_hours = round(sleeper_hours, 1)
        driving_hours = round(driving_hours, 1) 
        onduty_hours = round(onduty_hours, 1)

        # Calculate total (should be very close to 24 hours)
        totals = round(off_duty_hours + sleeper_hours + driving_hours + onduty_hours, 1)

        # FMCSA Compliance Validation
        print(f"Day {day_num} HOS Summary:")
        print(f"  Driving: {driving_hours}h (Max 11h)")
        print(f"  On Duty: {onduty_hours}h (Max 14h)")
        print(f"  Off Duty: {off_duty_hours}h")
        print(f"  Sleeper: {sleeper_hours}h")
        print(f"  Total: {totals}h")

        # Validate against FMCSA limits
        if driving_hours > 11:
            print(f"⚠️ VIOLATION: Day {day_num} exceeds 11h driving limit!")
        if onduty_hours > 14:
            print(f"⚠️ VIOLATION: Day {day_num} exceeds 14h duty limit!")
        if totals < 23.5 or totals > 24.5:
            print(f"⚠️ WARNING: Day {day_num} totals {totals}h, expected ~24h")

        # Draw the totals on the PDF
        draw.text((470, 185), f"{off_duty_hours:.1f}", fill="black", font=font)
        draw.text((470, 204), f"{sleeper_hours:.1f}", fill="black", font=font) 
        draw.text((470, 220), f"{driving_hours:.1f}", fill="black", font=font)
        draw.text((470, 234), f"{onduty_hours:.1f}", fill="black", font=font)
        draw.text((470, 266), f"{totals:.1f}", fill="black", font=font)


        y_docs = 420
        for stop in fuel_stops:
            # draw.text((33, y_docs), stop["description"], fill="black", font=font)
            y_docs += 20

        # Save this day's log into buffer
        buf = io.BytesIO()
        template.save(buf, "PDF")
        pdfs.append(buf.getvalue())
        buf.close()

        # === Merge PDFs if multiple days ===
    final_buf = merge_pdfs_with_spacing(pdfs)


    return FileResponse(
        final_buf,
        as_attachment=True,
        filename=f"driver_log_{datetime.now().strftime('%Y%m%d_%H%M')}.pdf",
        content_type="application/pdf"
    )

@api_view(['GET'])
def trip_summary(request, trip_id=None):
    """Get summary of planned trips"""
    return Response({
        "message": "Trip summary endpoint",
        "available_endpoints": ["POST /api/plan-trip/", "POST /api/generate-log/"]
    })