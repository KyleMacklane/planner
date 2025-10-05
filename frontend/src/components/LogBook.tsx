import React from 'react';
import { Button } from './ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from './ui/card';
import { FileText, Download, Clock, MapPin, Maximize2 } from 'lucide-react';

interface LogBookProps {
  tripData: any;
  showLogBook: boolean;
  onGenerateLogBook: () => void;
}

const LogBook: React.FC<LogBookProps> = ({ tripData, showLogBook, onGenerateLogBook }) => {
  if (!showLogBook) {
    return (
      <Card className="border-0 shadow-none h-full flex items-center justify-center">
        <CardContent className="text-center py-12">
          <FileText className="h-16 w-16 text-gray-300 mx-auto mb-4" />
          <h3 className="text-lg font-semibold text-gray-500 mb-2">
            No Trip Generated Yet
          </h3>
          <p className="text-gray-400">
            Generate a trip plan to see the log book preview
          </p>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className="border-0 shadow-none h-full flex flex-col">
      <CardHeader className="pb-4">
        <CardTitle className="flex items-center gap-2 text-2xl">
          <FileText className="h-6 w-6 text-green-600" />
          Driver Log Book
        </CardTitle>
        <CardDescription>
          Preview and download your filled log book
        </CardDescription>
      </CardHeader>
      
      <CardContent className="space-y-6 flex-1 flex flex-col">
        {/* Trip Summary */}
        {tripData && (
          <div className="bg-blue-50 rounded-lg p-4 space-y-3">
            <h4 className="font-semibold text-blue-900">Trip Summary</h4>
            <div className="grid grid-cols-2 gap-4 text-sm">
              <div className="flex items-center gap-2">
                <MapPin className="h-4 w-4 text-blue-600" />
                <span>Distance: <strong>{tripData.distance_km} km</strong></span>
              </div>
              <div className="flex items-center gap-2">
                <Clock className="h-4 w-4 text-blue-600" />
                <span>Duration: <strong>{tripData.duration_hr} hrs</strong></span>
              </div>
              <div>
                <span>Days Required: <strong>{tripData.total_days}</strong></span>
              </div>
              <div>
                <span>Cycle Remaining: <strong>{tripData.hos_summary?.cycle_hours_remaining} hrs</strong></span>
              </div>
            </div>
          </div>
        )}

        {/* Log Book Preview */}
        <div className="flex-1 flex flex-col min-h-0">
          
          <div className="border-2 border-gray-200 rounded-lg bg-white overflow-hidden flex-1 min-h-0">
            <div className="h-full overflow-auto"> 

                <div className="mt-4">
                <div className="flex items-center justify-between mb-2">
                    <h4 className="font-semibold text-gray-700">Log Book Template</h4>
                    <div className="flex items-center gap-2 text-sm text-gray-500">
                    <Maximize2 className="h-4 w-4" />
                    <span>Scroll to view</span>
                    </div>
                </div>
                
                
                <div className="border-2 border-gray-200 rounded-lg bg-white overflow-hidden" style={{ height: '300px' }}>
                    <div className="h-full overflow-auto">
                    <img 
                        src="/daily_log_template.png" 
                        alt="Driver Log Template"
                        className="w-full h-auto"
                    />
                    </div>
                </div>
                </div>
            </div>
          </div>
          
          <p className="text-xs text-gray-500 text-center mt-2">
            This is a preview of the log book template
          </p>
        </div>

        {/* Generate Log Book Button */}
        <div className="flex-shrink-0"> {/* Prevents button from being pushed out */}
          <Button 
            onClick={onGenerateLogBook}
            className="w-full h-12 text-lg bg-green-600 hover:bg-green-700"
          >
            <Download className="h-5 w-5 mr-2" />
            Generate and Download Log Book
          </Button>
        </div>

        {/* HOS Compliance Info */}
        {/* <div className="bg-green-50 border border-green-200 rounded-lg p-4 flex-shrink-0">
          <h4 className="font-semibold text-green-900 mb-2">HOS Compliance</h4>
          <ul className="text-sm text-green-800 space-y-1">
            <li>• 11-hour driving limit enforced</li>
            <li>• 14-hour duty limit enforced</li>
            <li>• 30-minute breaks after 8 hours</li>
            <li>• 70-hour/8-day cycle tracked</li>
          </ul>
        </div> */}
      </CardContent>
    </Card>
  );
};

export default LogBook;