import React, { useState, useEffect } from 'react';
import { MapContainer, TileLayer, Marker, Popup, Polyline } from 'react-leaflet';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from './ui/card';
import { Map, Navigation, Clock, TrendingUp, Fuel, Car, Coffee } from 'lucide-react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

// Fix for default markers
delete (L.Icon.Default.prototype as any)._getIconUrl;
L.Icon.Default.mergeOptions({
    iconRetinaUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-icon-2x.png',
    iconUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-icon.png',
    shadowUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-shadow.png',
});

// Custom icons
const createCustomIcon = (color: string) => new L.Icon({
    iconUrl: `https://raw.githubusercontent.com/pointhi/leaflet-color-markers/master/img/marker-icon-2x-${color}.png`,
    shadowUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/0.7.7/images/marker-shadow.png',
    iconSize: [25, 41],
    iconAnchor: [12, 41],
    popupAnchor: [1, -34],
    shadowSize: [41, 41]
});

const startIcon = createCustomIcon('green');
const pickupIcon = createCustomIcon('blue');
const dropoffIcon = createCustomIcon('red');
const restStopIcon = createCustomIcon('orange');
const fuelStopIcon = createCustomIcon('yellow');
const breakStopIcon = createCustomIcon('violet');

interface RouteMapProps {
    tripData: any;
}

interface StopLocation {
    type: 'start' | 'pickup' | 'dropoff' | 'rest' | 'fuel' | 'break';
    description: string;
    coordinates: [number, number]; // [lat, lng]
    day?: number;
    time?: string;
    duration?: string;
}

const RouteMap: React.FC<RouteMapProps> = ({ tripData }) => {
    const [stopLocations, setStopLocations] = useState<StopLocation[]>([]);
    const [routeCoordinates, setRouteCoordinates] = useState<[number, number][]>([]);
    const [mapCenter, setMapCenter] = useState<[number, number]>([39.8283, -98.5795]);

    // Convert backend [lon, lat] to Leaflet [lat, lon]
    const convertCoordinates = (coords: [number, number]): [number, number] => {
        return [coords[1], coords[0]]; // Swap from [lon, lat] to [lat, lon]
    };

    const processRouteGeometry = () => {
        console.log('=== DEBUGGING GEOMETRY ===');
        console.log('Geometry data:', tripData?.geometry);
        console.log('Geometry type:', typeof tripData?.geometry);

        if (Array.isArray(tripData?.geometry)) {
            console.log('Geometry array length:', tripData.geometry.length);
        }

        // If we have detailed geometry from backend, use it
        if (tripData?.geometry && Array.isArray(tripData.geometry) && tripData.geometry.length > 3) {
            console.log('✅ Using detailed backend geometry with', tripData.geometry.length, 'points');
            const coordinates = tripData.geometry.map((coord: number[]) =>
                convertCoordinates(coord as [number, number])
            );
            setRouteCoordinates(coordinates);
            const midIndex = Math.floor(coordinates.length / 2);
            setMapCenter(coordinates[midIndex]);
        } else {
            console.log('❌ Backend only provided', tripData?.geometry?.length || 0, 'points');
            console.log('Using coordinate fallback - this will show straight lines');

            // Fallback to basic coordinates
            if (tripData?.coordinates) {
                const { start, pickup, dropoff } = tripData.coordinates;
                if (start && pickup && dropoff) {
                    const fallbackRoute = [
                        convertCoordinates(start),
                        convertCoordinates(pickup),
                        convertCoordinates(dropoff)
                    ];
                    setRouteCoordinates(fallbackRoute);
                    setMapCenter(fallbackRoute[1]);
                }
            }
        }
    };

    const generateStopLocations = () => {
        if (!tripData?.coordinates) return;

        const stops: StopLocation[] = [];

        try {
            // Add main locations from coordinates
            if (tripData.coordinates.start) {
                stops.push({
                    type: 'start',
                    description: `Start: ${tripData.current_location}`,
                    coordinates: convertCoordinates(tripData.coordinates.start),
                    day: 1,
                    time: 'Beginning'
                });
            }

            if (tripData.coordinates.pickup) {
                stops.push({
                    type: 'pickup',
                    description: `Pickup: ${tripData.pickup}`,
                    coordinates: convertCoordinates(tripData.coordinates.pickup),
                    day: 1,
                    time: 'Morning'
                });
            }

            if (tripData.coordinates.dropoff) {
                stops.push({
                    type: 'dropoff',
                    description: `Dropoff: ${tripData.dropoff}`,
                    coordinates: convertCoordinates(tripData.coordinates.dropoff),
                    day: tripData.total_days || 1,
                    time: 'End'
                });
            }

            // DEBUG: Check timeline content
            console.log('=== TIMELINE ANALYSIS ===');
            if (tripData.timeline) {
                tripData.timeline.forEach((segment: any, index: number) => {
                    console.log(`Segment ${index}:`, {
                        day: segment.day,
                        status: segment.status,
                        description: segment.description,
                        start: segment.start,
                        end: segment.end
                    });
                });
            }

            //  Add rest stops and breaks along the actual route
            if (tripData.timeline && routeCoordinates.length > 10) {
                //  Look for Off Duty segments
                const offDutySegments = tripData.timeline.filter((segment: any) =>
                    segment.status === 'Off Duty'
                );

                console.log('All Off Duty segments:', offDutySegments.length);

                // Look for segments with rest/break keywords
                const keywordRestSegments = tripData.timeline.filter((segment: any) => {
                    const desc = (segment.description || '').toLowerCase();
                    return desc.includes('rest') ||
                        desc.includes('break') ||
                        desc.includes('10-hour') ||
                        desc.includes('30-minute') ||
                        desc.includes('off duty');
                });

                console.log('Keyword rest segments:', keywordRestSegments.length);

               
                const allRestSegments = [...offDutySegments];
                keywordRestSegments.forEach((segment: any) => {
                    if (!allRestSegments.includes(segment)) {
                        allRestSegments.push(segment);
                    }
                });

                console.log('Total rest segments to process:', allRestSegments.length);

                // Process rest segments
                allRestSegments.forEach((segment: any, index: number) => {
                    let stopType: 'rest' | 'break' | null = null;
                    let duration = '';
                    const desc = (segment.description || '').toLowerCase();

                    // Determine stop type based on description
                    if (desc.includes('10-hour') || desc.includes('rest')) {
                        stopType = 'rest';
                        duration = '10 hours';
                    } else if (desc.includes('30-minute') || desc.includes('break')) {
                        stopType = 'break';
                        duration = '30 minutes';
                    } else {
                        // Default: if it's a long Off Duty segment, assume it's rest
                        if (segment.status === 'Off Duty') {
                            stopType = 'rest';
                            duration = '10 hours';
                        }
                    }

                    if (stopType) {
                        // Smart positioning based on day and segment index
                        let positionRatio = 0.3;
                        if (segment.day === 2) positionRatio = 0.5;
                        if (segment.day === 3) positionRatio = 0.7;
                        if (segment.day > 3) positionRatio = 0.3 + ((segment.day - 1) * 0.2);

                        // Add some variation based on index to avoid overlapping
                        positionRatio += (index * 0.05);

                        const segmentIndex = Math.floor(routeCoordinates.length * positionRatio);
                        const coordinates = routeCoordinates[Math.min(segmentIndex, routeCoordinates.length - 1)];

                        stops.push({
                            type: stopType,
                            description: segment.description || `${stopType} stop`,
                            coordinates: coordinates,
                            duration: duration,
                            day: segment.day || 1,
                            time: segment.start && segment.end ? `${segment.start} - ${segment.end}` : 'Overnight'
                        });

                        console.log(`✅ Added ${stopType} stop:`, segment.description);
                    }
                });
            }

            // Add fuel stops along the actual route
            if (tripData.fuel_stops && routeCoordinates.length > 10) {
                console.log('Found fuel stops:', tripData.fuel_stops.length);

                tripData.fuel_stops.forEach((fuelStop: any, index: number) => {
                    let coordinates: [number, number];

                    // Calculate position based on mileage (1000 miles = ~1609 km)
                    const targetDistanceKm = 1609; // 1000 miles in km
                    const totalDistanceKm = tripData.distance_km;

                    if (totalDistanceKm > targetDistanceKm) {
                        // Find the point along the route that's approximately 1609 km from start
                        const targetRatio = targetDistanceKm / totalDistanceKm;
                        const segmentIndex = Math.floor(routeCoordinates.length * targetRatio);
                        coordinates = routeCoordinates[Math.min(segmentIndex, routeCoordinates.length - 1)];
                        console.log(`Fuel stop positioned at ${Math.round(targetRatio * 100)}% of journey (${targetDistanceKm} km)`);
                    } else {
                        // If total journey is less than 1000 miles, place fuel stop at 80% of journey
                        const segmentIndex = Math.floor(routeCoordinates.length * 0.8);
                        coordinates = routeCoordinates[Math.min(segmentIndex, routeCoordinates.length - 1)];
                        console.log(`Journey is only ${totalDistanceKm} km, fuel stop positioned at 80%`);
                    }

                    stops.push({
                        type: 'fuel',
                        description: fuelStop.description || `Fuel Stop ${index + 1}`,
                        coordinates: coordinates,
                        duration: '30 minutes',
                        day: fuelStop.day,
                        time: 'As needed'
                    });
                });
            }

            // FALLBACK: If no rest stops were found but timeline exists, create them based on days
            const hasRestStops = stops.some(stop => stop.type === 'rest' || stop.type === 'break');
            if (!hasRestStops && tripData.timeline && routeCoordinates.length > 10) {
                console.log('No rest stops found in timeline, creating fallback stops');

                const totalDays = tripData.total_days || 1;
                for (let day = 1; day <= totalDays; day++) {
                    const positionRatio = 0.3 + ((day - 1) * 0.3);
                    const segmentIndex = Math.floor(routeCoordinates.length * positionRatio);
                    const coordinates = routeCoordinates[Math.min(segmentIndex, routeCoordinates.length - 1)];

                    stops.push({
                        type: 'rest',
                        description: `10-hour rest period (Day ${day})`,
                        coordinates: coordinates,
                        duration: '10 hours',
                        day: day,
                        time: 'Overnight'
                    });
                }
            }

            // SAFETY CHECKS: Ensure all required stops are included
            const hasDropoff = stops.some(stop => stop.type === 'dropoff');
            if (!hasDropoff && tripData.coordinates?.dropoff) {
                console.log('⚠️ Adding missing dropoff stop');
                stops.push({
                    type: 'dropoff',
                    description: `Dropoff: ${tripData.dropoff}`,
                    coordinates: convertCoordinates(tripData.coordinates.dropoff),
                    day: tripData.total_days || 1,
                    time: 'End'
                });
            }

            const hasStart = stops.some(stop => stop.type === 'start');
            if (!hasStart && tripData.coordinates?.start) {
                console.log('⚠️ Adding missing start stop');
                stops.push({
                    type: 'start',
                    description: `Start: ${tripData.current_location}`,
                    coordinates: convertCoordinates(tripData.coordinates.start),
                    day: 1,
                    time: 'Beginning'
                });
            }

            const hasPickup = stops.some(stop => stop.type === 'pickup');
            if (!hasPickup && tripData.coordinates?.pickup) {
                console.log('⚠️ Adding missing pickup stop');
                stops.push({
                    type: 'pickup',
                    description: `Pickup: ${tripData.pickup}`,
                    coordinates: convertCoordinates(tripData.coordinates.pickup),
                    day: 1,
                    time: 'Morning'
                });
            }

            console.log('✅ Generated stops:', stops.length);
            stops.forEach((stop, index) => {
                console.log(`Stop ${index}: ${stop.type} - ${stop.description}`);
            });

            setStopLocations(stops);

        } catch (error) {
            console.error('Error generating stop locations:', error);
        }
    };

    const getIconForStopType = (type: StopLocation['type']) => {
        switch (type) {
            case 'start': return startIcon;
            case 'pickup': return pickupIcon;
            case 'dropoff': return dropoffIcon;
            case 'rest': return restStopIcon;
            case 'fuel': return fuelStopIcon;
            case 'break': return breakStopIcon;
            default: return startIcon;
        }
    };

    
    useEffect(() => {
        if (tripData) {
            processRouteGeometry();
        }
    }, [tripData]);

    useEffect(() => {
        if (routeCoordinates.length > 0 && tripData) {
            console.log('Route coordinates updated, regenerating stops...');
            generateStopLocations();
        }
    }, [routeCoordinates, tripData]);

    useEffect(() => {
        if (stopLocations.length > 0) {
            // Debug dropoff positioning
            if (tripData?.coordinates?.dropoff) {
                const dropoffCoords = convertCoordinates(tripData.coordinates.dropoff);
                console.log('=== DROPOFF DEBUG ===');
                console.log('Raw dropoff coords:', tripData.coordinates.dropoff);
                console.log('Converted dropoff coords:', dropoffCoords);
                console.log('Dropoff in stopLocations:', stopLocations.find(s => s.type === 'dropoff'));
                if (routeCoordinates.length > 0) {
                    console.log('All coordinates bounds:', L.latLngBounds(routeCoordinates));
                    console.log('Dropoff within bounds:', L.latLngBounds(routeCoordinates).contains(dropoffCoords));
                }
            }

            // Final debug state
            console.log('=== FINAL DEBUG ===');
            console.log('Route points:', routeCoordinates.length);
            console.log('All stops to display:', stopLocations);
            console.log('Start location:', stopLocations.find(s => s.type === 'start'));
            console.log('Pickup location:', stopLocations.find(s => s.type === 'pickup'));
            console.log('Dropoff location:', stopLocations.find(s => s.type === 'dropoff'));
            console.log('Fuel stops:', stopLocations.filter(s => s.type === 'fuel'));
            console.log('Rest stops:', stopLocations.filter(s => s.type === 'rest'));
            console.log('Break stops:', stopLocations.filter(s => s.type === 'break'));
        }
    }, [stopLocations]);

    if (!tripData) {
        return (
            <Card className="border-0 shadow-none">
                <CardHeader>
                    <CardTitle className="flex items-center gap-2 text-2xl">
                        <Map className="h-6 w-6 text-blue-600" />
                        Route Map & Information
                    </CardTitle>
                    <CardDescription>
                        Trip route and details will appear here after generation
                    </CardDescription>
                </CardHeader>
                <CardContent>
                    <div className="border-2 border-dashed border-gray-300 rounded-lg p-12 bg-gray-50 text-center">
                        <Map className="h-16 w-16 text-gray-300 mx-auto mb-4" />
                        <p className="text-gray-500 text-lg">
                            Generate a trip to view the route map and stops information
                        </p>
                    </div>
                </CardContent>
            </Card>
        );
    }

    // Extract driving segments and rest stops from timeline
    const drivingSegments = tripData.timeline
        ? tripData.timeline.filter((segment: any) => segment.status === 'Driving')
        : [];
    const restStops = tripData.timeline
        ? tripData.timeline.filter((segment: any) => segment.status === 'Off Duty' && (segment.description?.includes('break') || segment.description?.includes('rest') || segment.description?.includes('10-hour') || segment.description?.includes('30-minute')))
        : [];

    const allPointsForBounds = [
        ...routeCoordinates,
        ...stopLocations.map(stop => stop.coordinates)
    ];

    return (
        <Card className="border-0 shadow-none">
            <CardHeader>
                <CardTitle className="flex items-center gap-2 text-2xl">
                    <Map className="h-6 w-6 text-blue-600" />
                    Route Map & Information
                </CardTitle>
                <CardDescription>
                    Interactive route map with stops, rests, and compliance information
                </CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
                {/* Interactive Map Section */}
                <div className="bg-white rounded-xl border-2 border-gray-200 overflow-hidden">
                    <div className="grid grid-cols-1 lg:grid-cols-4 h-96">
                        {/* Map Container */}
                        <div className="lg:col-span-3 h-96">
                            {routeCoordinates.length > 0 ? (
                                <MapContainer
                                    center={mapCenter}
                                    zoom={6}
                                    style={{ height: '100%', width: '100%' }}
                                    scrollWheelZoom={true}
                                    bounds={allPointsForBounds.length > 0 ? L.latLngBounds(allPointsForBounds) : undefined}
                                    boundsOptions={{ padding: [50, 50] }}
                                >
                                    <TileLayer
                                        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
                                        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
                                    />

                                    {/* Route Polyline */}
                                    <Polyline
                                        positions={routeCoordinates}
                                        color="#3b82f6"
                                        weight={6}
                                        opacity={0.7}
                                    />

                                    {/* Stop Markers */}
                                    {stopLocations.map((stop, index) => (
                                        <Marker
                                            key={index}
                                            position={stop.coordinates}
                                            icon={getIconForStopType(stop.type)}
                                        >
                                            <Popup>
                                                <div className="text-center min-w-48">
                                                    <strong className="capitalize">{stop.type}</strong><br />
                                                    <p className="text-sm">{stop.description}</p>
                                                    {stop.day && <p className="text-xs">Day {stop.day}</p>}
                                                    {stop.time && <p className="text-xs">Time: {stop.time}</p>}
                                                    {stop.duration && <p className="text-xs">Duration: {stop.duration}</p>}
                                                </div>
                                            </Popup>
                                        </Marker>
                                    ))}
                                    {/* Temporary debug marker for dropoff */}
                                    {tripData?.coordinates?.dropoff && (
                                        <Marker
                                            position={convertCoordinates(tripData.coordinates.dropoff)}
                                            icon={dropoffIcon}
                                        >
                                            <Popup>
                                                <div className="text-center min-w-48">
                                                    <strong>DEBUG: Dropoff</strong><br/>
                                                    <p className="text-sm">{tripData.dropoff}</p>
                                                    <p className="text-xs">Coordinates: {convertCoordinates(tripData.coordinates.dropoff).join(', ')}</p>
                                                </div>
                                            </Popup>
                                        </Marker>
                                    )}
                                </MapContainer>
                            ) : (
                                <div className="h-full flex items-center justify-center bg-gray-100">
                                    <div className="text-center text-gray-500">
                                        <Map className="h-12 w-12 mx-auto mb-2" />
                                        <p>Loading route...</p>
                                    </div>
                                </div>
                            )}
                        </div>

                        {/* Map Legend & Stops Info */}
                        <div className="lg:col-span-1 bg-gray-50 p-4 border-l border-gray-200 h-96 overflow-y-auto">
                            <h4 className="font-semibold text-gray-900 mb-4">Stops & Legend</h4>

                            <div className="space-y-3 mb-4">
                                <div className="flex items-center gap-2">
                                    <div className="w-4 h-4 bg-green-500 rounded-full"></div>
                                    <span className="text-sm">Start Location</span>
                                </div>
                                <div className="flex items-center gap-2">
                                    <div className="w-4 h-4 bg-blue-500 rounded-full"></div>
                                    <span className="text-sm">Pickup Point</span>
                                </div>
                                <div className="flex items-center gap-2">
                                    <div className="w-4 h-4 bg-red-500 rounded-full"></div>
                                    <span className="text-sm">Dropoff Point</span>
                                </div>
                                <div className="flex items-center gap-2">
                                    <div className="w-4 h-4 bg-orange-500 rounded-full"></div>
                                    <span className="text-sm">Rest Stop</span>
                                </div>
                                <div className="flex items-center gap-2">
                                    <div className="w-4 h-4 bg-yellow-500 rounded-full"></div>
                                    <span className="text-sm">Fuel Stop</span>
                                </div>
                                <div className="flex items-center gap-2">
                                    <div className="w-4 h-4 bg-violet-500 rounded-full"></div>
                                    <span className="text-sm">Break</span>
                                </div>
                            </div>

                            <div className="mt-4">
                                <h5 className="font-semibold text-gray-900 mb-2">Scheduled Stops</h5>
                                <div className="space-y-2 text-sm">
                                    {stopLocations.filter(stop =>
                                        ['rest', 'fuel', 'break'].includes(stop.type)
                                    ).map((stop, index) => (
                                        <div key={index} className="flex items-center gap-2 p-2 bg-white rounded border">
                                            <div className={`w-3 h-3 rounded-full ${stop.type === 'rest' ? 'bg-orange-500' :
                                                stop.type === 'fuel' ? 'bg-yellow-500' :
                                                    'bg-violet-500'
                                                }`}></div>
                                            <div className="flex-1">
                                                <p className="font-medium text-xs">{stop.description}</p>
                                                <p className="text-xs text-gray-500">
                                                    Day {stop.day} • {stop.time}
                                                </p>
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            </div>
                        </div>
                    </div>
                </div>

                {/* Key Metrics Grid */}
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                    <div className="bg-white border border-gray-200 rounded-lg p-4 text-center shadow-sm">
                        <TrendingUp className="h-8 w-8 text-blue-600 mx-auto mb-2" />
                        <h4 className="font-semibold text-gray-900">Total Distance</h4>
                        <p className="text-2xl font-bold text-blue-600">{tripData.distance_km} km</p>
                    </div>

                    <div className="bg-white border border-gray-200 rounded-lg p-4 text-center shadow-sm">
                        <Clock className="h-8 w-8 text-green-600 mx-auto mb-2" />
                        <h4 className="font-semibold text-gray-900">Total Duration</h4>
                        <p className="text-2xl font-bold text-green-600">{tripData.duration_hr} hrs</p>
                    </div>

                    <div className="bg-white border border-gray-200 rounded-lg p-4 text-center shadow-sm">
                        <Navigation className="h-8 w-8 text-orange-600 mx-auto mb-2" />
                        <h4 className="font-semibold text-gray-900">Days Required</h4>
                        <p className="text-2xl font-bold text-orange-600">{tripData.total_days}</p>
                    </div>

                    <div className="bg-white border border-gray-200 rounded-lg p-4 text-center shadow-sm">
                        <Fuel className="h-8 w-8 text-purple-600 mx-auto mb-2" />
                        <h4 className="font-semibold text-gray-900">Fuel Stops</h4>
                        <p className="text-2xl font-bold text-purple-600">
                            {tripData.fuel_stops?.length || 0}
                        </p>
                    </div>
                </div>

                {/* Additional Information Grid */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    <div className="bg-blue-50 rounded-lg p-4">
                        <div className="flex items-center gap-2 mb-2">
                            <Car className="h-5 w-5 text-blue-600" />
                            <h4 className="font-semibold text-blue-900">Driving Segments</h4>
                        </div>
                        <p className="text-2xl font-bold text-blue-600">{drivingSegments.length}</p>
                        <p className="text-sm text-blue-700">Total driving portions</p>
                    </div>

                    <div className="bg-green-50 rounded-lg p-4">
                        <div className="flex items-center gap-2 mb-2">
                            <Coffee className="h-5 w-5 text-green-600" />
                            <h4 className="font-semibold text-green-900">Rest Breaks</h4>
                        </div>
                        <p className="text-2xl font-bold text-green-600">{restStops.length}</p>
                        <p className="text-sm text-green-700">Scheduled breaks</p>
                    </div>

                    <div className="bg-purple-50 rounded-lg p-4">
                        <div className="flex items-center gap-2 mb-2">
                            <Fuel className="h-5 w-5 text-purple-600" />
                            <h4 className="font-semibold text-purple-900">Cycle Remaining</h4>
                        </div>
                        <p className="text-2xl font-bold text-purple-600">
                            {tripData.hos_summary?.cycle_hours_remaining || 0}h
                        </p>
                        <p className="text-sm text-purple-700">70-hour cycle</p>
                    </div>
                </div>

                {/* Steps Instructions */}
                {tripData.steps && tripData.steps.length > 0 && (
                    <div className="bg-gray-50 rounded-xl p-6 border">
                        <h4 className="font-semibold text-gray-900 mb-4 text-lg">Turn-by-Turn Directions</h4>
                        <div className="space-y-3 max-h-64 overflow-y-auto">
                            {tripData.steps.slice(0, 10).map((step: any, index: number) => (
                                <div key={index} className="flex items-start gap-3 p-3 bg-white rounded-lg border">
                                    <div className="w-6 h-6 bg-blue-500 text-white rounded-full flex items-center justify-center text-sm font-bold flex-shrink-0">
                                        {index + 1}
                                    </div>
                                    <div>
                                        <p className="text-sm font-medium">{step.instruction}</p>
                                        <p className="text-xs text-gray-500 mt-1">
                                            {Math.round(step.distance)}m • {Math.round(step.duration / 60)}min
                                        </p>
                                    </div>
                                </div>
                            ))}
                        </div>
                        {tripData.steps.length > 10 && (
                            <p className="text-sm text-gray-500 mt-3 text-center">
                                +{tripData.steps.length - 10} more steps...
                            </p>
                        )}
                    </div>
                )}
            </CardContent>
        </Card>
    );
};

export default RouteMap;